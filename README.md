# Office AI Toolbox — Frontend v0.1

Frontend statis berbasis Vanilla HTML/CSS/JavaScript, siap untuk GitHub Pages.

## Menjalankan lokal
Buka `index.html` di browser.

## Deploy ke GitHub Pages
1. Buat repository GitHub.
2. Upload `index.html` ke root repository.
3. Buka Settings → Pages.
4. Pilih Deploy from a branch, branch `main`, folder `/ (root)`.
5. Simpan dan tunggu URL Pages aktif.

## Yang sudah berfungsi
- Easy Mode dengan checkbox preset prompt di enam kategori.
- Pencarian preset dan multi-select.
- Upload banyak file dan drag-and-drop.
- Hapus file dari daftar.
- Instruksi tambahan dan preferensi output.
- Penyusunan prompt gabungan secara otomatis.
- Preview dan salin prompt.
- AI Chat demo, navigasi, riwayat lokal selama sesi.
- Responsive layout untuk desktop dan mobile.

## Belum diaktifkan
- Pengiriman file dan prompt ke model AI.
- Pemilihan model tercepat / race antar-provider.
- Pembuatan dan pengunduhan file hasil.
- Persistensi riwayat lintas sesi.

## Arsitektur integrasi berikutnya
GitHub Pages (frontend) → Cloudflare Worker (API proxy/orchestrator) → provider AI.
API key tidak boleh diletakkan di frontend. Backend berikutnya perlu meneruskan file dengan format yang didukung provider, menyusun prompt dari preset, menangani timeout/fallback, dan mengembalikan hasil file.
