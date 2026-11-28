# 🎬 JJ HD Enhancer — TikTok Video Quality Booster

**JJ HD Enhancer** adalah aplikasi web 100% client-side (berjalan langsung di browser tanpa server/backend) untuk meningkatkan kualitas visual video pendek TikTok (10–30 detik) menggunakan **HTML5 Canvas**, **WebGL Shaders**, dan **MediaRecorder API**.

## ✨ Fitur Utama

1. **Upload & Preview Interaktif**
   - Mendukung drag & drop maupun file picker (HP Android/iOS & PC) untuk format MP4, WebM, dan MOV.
   - Menampilkan indikator nama file, resolusi asli, dan durasi video.
   - **Split-Screen Comparison (Before vs After)**: Geser garis slider secara real-time saat video diputar untuk membandingkan tampilan asli dengan hasil WebGL enhancement.
   - Kontrol Play/Pause, Mute/Unmute, dan Seek Progress Bar.

2. **Preset Khusus Konten TikTok & Kontrol Manual**
   - **Soft HD**: Penajaman halus dengan warna natural.
   - **Crispy JJ / HDR**: Ketajaman tinggi (Unsharp Mask), kontras tegas, dan saturasi cerah khas editan jedag-jedug TikTok.
   - **4K Ultra Clear**: Ketajaman maksimal, kejernihan detail, dan koreksi pencahayaan seimbang.
   - **Kontrol Manual Real-Time**: Sharpness, Contrast / HDR Look, Saturation, Brightness, dan Denoise / Smoothing.

3. **Export & Render Client-Side**
   - Pilihan resolusi target: **1080p Full HD** (rekomendasi TikTok), **2K (1440p)**, dan **4K (2160p)**.
   - Pilihan Frame Rate: **60 FPS** dan **120 FPS** (dengan frame blending).
   - Pilihan Bitrate: **Standard (12 Mbps)**, **High (25 Mbps)**, dan **Ultra (45 Mbps)** agar video tetap tajam dan tidak pecah oleh kompresi TikTok.
   - Mempertahankan audio asli video, lengkap dengan progress bar, estimasi waktu, dan tombol download.

## 🚀 Cara Penggunaan

1. Buka aplikasi di browser modern (Chrome, Lemur Browser, Edge, Safari).
2. Klik **Pilih Video dari Perangkat** atau drag & drop video pendek (disarankan 10–30 detik).
3. Pilih salah satu **Preset TikTok** atau atur slider manual sambil menggeser garis **Before / After** di layar preview.
4. Pilih target **Resolusi**, **FPS**, dan **Bitrate** di panel export.
5. Klik **⚡ Render & Export Video HD** dan tunggu hingga 100%.
6. Klik **⬇️ Download Hasil Video**, lalu upload hasilnya ke TikTok (disarankan lewat `tiktok.com` di browser atau koneksi WiFi stabil).

## 🛠️ Teknologi

- **HTML5 & CSS3** (Dark-mode responsive UI)
- **WebGL Fragment Shaders** (GPU Unsharp Mask, Edge-Aware Denoise, S-Curve HDR Contrast, Rec.709 Saturation)
- **MediaRecorder API & Web Audio API** (Client-side encoding & audio preservation)
- **Static Hosting Ready** (100% kompatibel dengan GitHub Pages)
