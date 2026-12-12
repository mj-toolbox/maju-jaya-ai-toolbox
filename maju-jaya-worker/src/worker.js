export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "*";
    const corsHeaders = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN && env.ALLOWED_ORIGIN !== "*" ? env.ALLOWED_ORIGIN : origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/api/generate") {
      try {
        const form = await request.formData();
        const tasks = JSON.parse(form.get("tasks") || "[]");
        const extra = String(form.get("extra") || "").trim();
        const language = String(form.get("language") || "Bahasa Indonesia");
        const modelMode = String(form.get("modelMode") || "smart");
        const files = form.getAll("files").filter((f) => f && typeof f.arrayBuffer === "function");

        const prompt = buildServerPrompt({ tasks, extra, language, files });
        const hasImages = files.some((f) => String(f.type || "").startsWith("image/"));
        const isComplex = tasks.length > 1 || files.length > 0 || extra.length > 120;

        // Hemat kuota: race 2 model hanya saat mode 'smart' dan tugas kompleks/ada file
        const candidates = getCandidates(env, { modelMode, isComplex, hasImages });
        if (!candidates.length) {
          return jsonResp({ error: "Belum ada provider AI yang dikonfigurasi di Worker secrets." }, 500, corsHeaders);
        }

        const results = await runRaceWithTimeout(candidates, prompt, files, 18000);
        const valid = results.filter((r) => r.ok && r.text && r.text.trim());

        if (!valid.length) {
          return jsonResp({ error: "Semua model yang dicoba gagal merespons atau terkena batas kuota." }, 502, corsHeaders);
        }

        // Evaluasi hasil (tidak mengandalkan kecepatan semata)
        const best = evaluateBestResult(valid, { language, hasTask: tasks.length > 0 || Boolean(extra) });

        // Hasil akhir bersih: tanpa prompt internal maupun skor evaluasi mentah
        return jsonResp({
          resultText: best.text.trim(),
          artifacts: []
        }, 200, corsHeaders);
      } catch (err) {
        return jsonResp({ error: err.message || "Terjadi kesalahan pada server." }, 500, corsHeaders);
      }
    }

    if (request.method === "POST" && url.pathname === "/api/chat") {
      try {
        const form = await request.formData();
        const message = String(form.get("message") || "").trim();
        const files = form.getAll("files").filter((f) => f && typeof f.arrayBuffer === "function");
        const prompt = `Anda adalah Smart Office Assistant Maju Jaya Stationery. Jawab dengan jelas, praktis, dan membantu.\n\nPesan:\n${message || "(Lampiran file)"}\n\nFile:\n${files.map((f) => `- ${f.name}`).join("\n") || "- Tidak ada"}`;

        const candidates = getCandidates(env, { modelMode: "eco", isComplex: false, hasImages: files.some((f) => f.type.startsWith("image/")) });
        const results = await runRaceWithTimeout(candidates, prompt, files, 15000);
        const best = results.find((r) => r.ok && r.text?.trim());

        if (!best) {
          return jsonResp({ reply: "Maaf, layanan AI sedang sibuk atau batas kuota tercapai. Silakan coba lagi." }, 502, corsHeaders);
        }
        return jsonResp({ reply: best.text.trim() }, 200, corsHeaders);
      } catch (err) {
        return jsonResp({ error: err.message || "Gagal memproses chat." }, 500, corsHeaders);
      }
    }

    return jsonResp({ status: "Maju Jaya Stationery AI Toolbox Backend Active" }, 200, corsHeaders);
  },
};

function jsonResp(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...headers },
  });
}

function buildServerPrompt({ tasks, extra, language, files }) {
  const taskList = tasks.length
    ? tasks.map((t, i) => `${i + 1}. ${t.title}`).join("\n")
    : "1. Kerjakan sesuai instruksi tambahan";

  const fileList = files.length
    ? files.map((f) => `- ${f.name} (${f.type || "unknown"}, ${f.size} bytes)`).join("\n")
    : "- Tidak ada file lampiran";

  return [
    "Anda adalah asisten administrasi dan operasional kantor untuk Maju Jaya Stationery.",
    `Bahasa hasil wajib: ${language}.`,
    "Jangan mengarang fakta atau angka yang tidak ada pada file/instruksi. Tandai bagian yang perlu dilengkapi dengan [LENGKAPI].",
    "Tampilkan hanya hasil akhir yang rapi dan siap pakai tanpa menjelaskan prompt atau proses penilaian.",
    `Pekerjaan:\n${taskList}`,
    `Instruksi tambahan:\n${extra || "Tidak ada"}`,
    `File lampiran:\n${fileList}`,
  ].join("\n\n");
}

function getCandidates(env, { modelMode, isComplex, hasImages }) {
  const list = [];
  if (env.GEMINI_API_KEY) {
    list.push({
      provider: "gemini",
      model: env.PRIMARY_MODEL || "gemini-2.5-flash",
      apiKey: env.GEMINI_API_KEY,
      supportsImage: true,
    });
  }
  if (env.GROQ_API_KEY && !hasImages) {
    list.push({
      provider: "groq",
      model: env.SECONDARY_MODEL || "llama-3.3-70b-versatile",
      apiKey: env.GROQ_API_KEY,
      supportsImage: false,
    });
  }
  if (modelMode === "eco" || !isComplex) {
    return list.slice(0, 1);
  }
  return list.slice(0, 2);
}

async function runRaceWithTimeout(candidates, prompt, files, timeoutMs) {
  const calls = candidates.map(async (c) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const text = await callProvider(c, prompt, files, controller.signal);
      return { ok: true, provider: c.provider, text };
    } catch (e) {
      return { ok: false, provider: c.provider, error: e.message };
    } finally {
      clearTimeout(timer);
    }
  });
  return Promise.all(calls);
}

async function callProvider(candidate, prompt, files, signal) {
  if (candidate.provider === "gemini") {
    const parts = [{ text: prompt }];
    for (const f of files.slice(0, 3)) {
      if (String(f.type || "").startsWith("image/") || f.type === "application/pdf") {
        const buf = await f.arrayBuffer();
        const b64 = arrayBufferToBase64(buf);
        parts.push({ inline_data: { mime_type: f.type, data: b64 } });
      } else if (f.size < 200000 && /\.(txt|csv|md|json)$/i.test(f.name)) {
        const txt = await f.text();
        parts.push({ text: `\n[Isi ${f.name}]:\n${txt.slice(0, 25000)}` });
      }
    }
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${candidate.model}:generateContent?key=${candidate.apiKey}`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts }] }),
      signal,
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}`);
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
  }

  if (candidate.provider === "groq") {
    let extraDocContext = "";
    for (const f of files.slice(0, 2)) {
      if (f.size < 200000 && /\.(txt|csv|md|json)$/i.test(f.name)) {
        const txt = await f.text();
        extraDocContext += `\n[Isi ${f.name}]:\n${txt.slice(0, 20000)}`;
      }
    }
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${candidate.apiKey}`,
      },
      body: JSON.stringify({
        model: candidate.model,
        messages: [{ role: "user", content: prompt + extraDocContext }],
        temperature: 0.3,
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Groq ${res.status}`);
    const data = await res.json();
    return data?.choices?.[0]?.message?.content || "";
  }

  throw new Error("Provider tidak dikenal");
}

function evaluateBestResult(validResults) {
  // Penilaian berbasis kelengkapan & struktur (tidak memilih hanya karena paling cepat)
  return validResults
    .map((item) => {
      const len = item.text.trim().length;
      const hasStructure = /[#\-•*1-9]/.test(item.text) ? 20 : 0;
      const completenessScore = Math.min(60, Math.floor(len / 40)) + hasStructure;
      return { ...item, score: completenessScore };
    })
    .sort((a, b) => b.score - a.score)[0];
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
