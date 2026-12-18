# Pixora — AI Artistic Photobooth

**Pixora** adalah aplikasi web photobooth berbasis kecerdasan buatan (AI) yang mengubah rangkaian foto pengunjung menjadi karya seni bergaya lukisan klasik, budaya Nusantara, hingga Cyberpunk secara otomatis. Dirancang untuk penggunaan di acara/booth lapangan (desktop kiosk maupun mobile), lengkap dengan panduan suara, kontrol gestur tangan, video musik 15 detik, bingkai photostrip otomatis, QR Code Google Drive, dan pengiriman hasil ke email.

---

## Tentang Project Ini

Pixora dikembangkan sebagai sistem photobooth interaktif (**Pos 1** dalam ekosistem **NesaMate**) yang memadukan pengalaman pemotretan modern dengan pemrosesan *image-to-image* AI.

Pengunjung cukup memasukkan nama, memilih salah satu dari **11 gaya seni**, lalu berpose sebanyak 5 kali. Dalam hitungan puluhan detik, sistem menghasilkan:
- **GIF Animasi** (kombinasi dinamis foto asli *before* & hasil AI *after*)
- **Video MP4 (15 Detik + Musik)** dengan genre musik otomatis sesuai tema (Gamelan untuk Nusantara, Klasik/Jazz untuk Eropa, Rock untuk Cyberpunk)
- **Frame Photostrip (3 Foto)** menggunakan template bingkai yang disinkronkan langsung dari Google Drive
- **Backup Frame Original** (tersimpan otomatis ke Google Drive & arsip ZIP tanpa mengganggu tampilan utama)
- **QR Code & Kirim Email** agar pengunjung bisa langsung mengunduh seluruh hasil dari ponsel mereka

---

## Penjelasan Program

### Arsitektur & Komponen Utama

| Komponen | File Utama | Fungsi |
| :--- | :--- | :--- |
| **Backend Server** | `photobooth.py` | Server Flask yang menangani antrean job AI, komposisi GIF/MP4/Frame, TTS panduan suara, integrasi NesaMate, dan Panel Admin. |
| **Frontend Kiosk & Mobile** | `templates/photobooth.html`, `static/photobooth.js`, `static/photobooth.css` | Antarmuka interaktif dengan kamera *full-screen* otomatis saat pemotretan desktop, keyboard virtual untuk email, kontrol gestur tangan, dan tampilan hasil 4-kartu. |
| **Upload & Email** | `gdrive_uploader.py` | Mengunggah hasil sesi ke Google Drive dan mengirim tautan unduhan ke email pengunjung melalui Google Apps Script (`GAS_WEBHOOK_URL`). |
| **Konfigurasi Terpusat** | NesaMate Bootstrap API + Supabase | Mengambil konfigurasi URL AI (Lab/Colab), Google Drive, dan pengaturan render secara terpusat dari `GET {NESAMATE_API_BASE}/pos/bootstrap` (cache TTL 45 detik) tanpa perlu redeploy. |

### Fitur Unggulan
- **Multi-Engine AI**: Mendukung 3 backend AI dengan pemantauan status independen di Panel Admin:
  1. **Server Lab / Bifrost (Qwen 2.1)**
  2. **Server Lab / Bifrost (Bonsai 4B)**
  3. **Google Colab (Qwen 2.1 Turbo)**
- **11 Gaya Seni & Tema Otomatis**: Termasuk tema **Nusantara**, **Eropa**, dan **Cyberpunk**, masing-masing terhubung otomatis ke folder frame dan musik yang sesuai.
- **Mode Render Detail Tinggi**: Mendukung mode *Grid* (`1152×768`) maupun *Single* (`1024×768`) dengan penajaman detail wajah untuk pemotretan jarak jauh.
- **Pengalaman Kiosk Lapangan**: Animasi kamera *full-screen* saat sesi foto dimulai, panduan suara otomatis, deteksi gestur tangan, dan keyboard virtual layar sentuh di halaman hasil.
- **Panel Admin Terproteksi**: Pengaturan API/Key tersamarkan (`*****`), cek kesehatan 3 server AI secara real-time, serta tombol aktif/nonaktif pilihan model AI.

---

## Flowchart Penggunaan User

```mermaid
flowchart TD
    A([Pengunjung Datang ke Booth]) --> B[Buka Pixora / Scan Token NesaMate]
    B --> C[Masukkan Nama Pengunjung]
    C --> D[Pilih 1 dari 11 Gaya Seni]
    D --> E[Klik Mulai Potret]
    E --> F[Kamera Full-Screen Otomatis]
    F --> G[Ambil 5 Foto dengan Hitung Mundur & Panduan Suara]
    G --> H[Pilih 3 Foto Terbaik untuk Frame]
    H --> I[Proses Render AI + GIF + Video MP4 Musik + Frame]
    I --> J[Upload Otomatis ke Google Drive & Generate QR Code]
    J --> K[Halaman Hasil: Preview GIF, Video MP4, Frame & QR]
    K --> L{Cara Ambil Hasil}
    L -->|Scan QR| M[Unduh Langsung dari Google Drive]
    L -->|Masukkan Email| N[Kirim Link Google Drive ke Email]
    L -->|Selesai| O[Klik Foto Lagi untuk Pengunjung Berikutnya]
```

---

## Cara Penggunaan (Untuk Developer)

### 1. Prasyarat
- **Python 3.10+**
- **FFmpeg** (terpasang di `PATH` sistem untuk pembuatan video MP4 + musik)
- Akses ke endpoint **NesaMate** (`NESAMATE_API_BASE` & `NESAMATE_POS_KEY`)
- Server AI aktif (Server Lab Bifrost atau Google Colab GPU minimal T4 15 GB / disarankan L4 22.5 GB)

### 2. Clone Repository & Install Dependensi
```bash
git clone https://github.com/putra/pixorabooth.git
cd pixorabooth

# Buat virtual environment (opsional tapi disarankan)
python -m venv venv
# Windows:
venv\Scripts\activate
# Linux/macOS:
source venv/bin/activate

# Install dependensi web
pip install -r requirements-web.txt
```

### 3. Konfigurasi `.env`
Buat file `.env` di root folder project. Pixora cukup membutuhkan **2 variabel wajib** berikut (konfigurasi AI, Google Drive, Email Webhook, dan Admin akan ditarik otomatis dari NesaMate):

```env
NESAMATE_API_BASE=https://nesamate.vercel.app/api
NESAMATE_POS_KEY=nesa-pos-1-secret-key
```

> **Catatan:** Untuk mengubah URL Google Colab (`IMAGE_API_URL` / `IMAGE_HEALTH_URL`), `GAS_WEBHOOK_URL`, folder musik, atau resolusi render (`Width`/`Height`), cukup ubah melalui halaman setup NesaMate (`/setup.html`) — Pixora otomatis menyinkronkannya dalam maksimal 45 detik tanpa restart.

### 4. Jalankan Aplikasi
```bash
python photobooth.py
```
Buka browser dan akses:
```text
http://127.0.0.1:5000
```

### 5. Struktur Direktori Penting
```text
pixorabooth/
├── photobooth.py              # Backend utama Flask & pipeline AI/media
├── gdrive_uploader.py         # Modul upload Google Drive & kirim email GAS
├── requirements-web.txt       # Daftar dependensi Python
├── templates/
│   └── photobooth.html        # Halaman utama kiosk, hasil, & panel admin
├── static/
│   ├── photobooth.js          # Logika kamera, gestur, suara, & UI interaktif
│   └── photobooth.css         # Styling responsif desktop & mobile
├── frame/                     # Cache lokal template frame (Cyberpunk/Eropa/Nusantara)
├── data/style-images/         # Thumbnail pilihan 11 gaya seni
└── docs/showcase/             # Dokumentasi hasil foto di lapangan
```

---

## Hasil Foto di Lapangan

Berikut beberapa dokumentasi pengujian **Pixora** langsung di lapangan beserta contoh hasil akhir **Frame Photostrip AI**:

<table>
  <tr>
    <td align="center" width="33%">
      <img src="docs/showcase/lapangan-1.jpg" alt="Pengujian Lapangan 1" width="100%" /><br />
      <sub><b>Sesi Foto Grup di Lapangan</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/showcase/lapangan-2.jpg" alt="Pengujian Lapangan 2" width="100%" /><br />
      <sub><b>Pengujian Pose & Jarak Kamera</b></sub>
    </td>
    <td align="center" width="33%">
      <img src="docs/showcase/lapangan-3.jpg" alt="Pengujian Lapangan 3" width="100%" /><br />
      <sub><b>Pengambilan Foto Outdoor</b></sub>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/showcase/hasil-frame.jpg" alt="Hasil Frame Photostrip AI Pixora" width="240" /><br />
  <sub><b>Contoh Output Frame Photostrip AI (@Pixora)</b></sub>
</p>
