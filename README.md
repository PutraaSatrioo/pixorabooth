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
- **Multi-Engine AI yang Dapat Dikonfigurasi**: Mendukung beberapa backend/engine AI secara fleksibel (seperti Server Lab / API eksternal maupun server GPU Google Colab) yang dapat diaktifkan, dinonaktifkan, diganti modelnya, dan dipantau status kesehatannya secara independen melalui Panel Admin.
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
- Server AI aktif (Server Lab / API AI yang dikonfigurasi, atau Google Colab dengan GPU minimal **NVIDIA L4 22.5 GB VRAM**)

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

### 5. Tutorial Instalasi Server AI di Google Colab

Jika menggunakan **Google Colab** sebagai server AI, pastikan runtime menggunakan **minimal GPU NVIDIA L4 (22.5 GB VRAM)** agar proses render cepat, stabil, dan mendukung *dynamic batching* (`MAX_BATCH_SIZE = 2`).

1. Buka [Google Colab](https://colab.research.google.com/) dan buat notebook baru.
2. Pilih menu **Runtime → Change runtime type → Hardware accelerator: L4 GPU**, lalu klik **Save**.
3. Jalankan **3 Cell** berikut secara berurutan:

#### Cell 1 — Install Dependensi & Cloudflared
```python
!pip install -U -q bitsandbytes accelerate "transformers>=5.17.0" fastapi uvicorn pillow requests
!pip install -U -q git+https://github.com/huggingface/diffusers.git
!wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O /usr/local/bin/cloudflared
!chmod +x /usr/local/bin/cloudflared

# Bersihkan sisa cache model lain agar disk Colab tidak penuh
!rm -rf ~/.cache/huggingface/hub/models--black-forest-labs--* ~/.cache/huggingface/hub/models--Qwen--Qwen-Image-Edit* ~/.cache/huggingface/hub/models--lightx2v--*

import bitsandbytes as bnb
from diffusers.utils import is_bitsandbytes_available
print("bitsandbytes:", bnb.__version__, "| terdeteksi diffusers:", is_bitsandbytes_available())
```

> **Penting:** Jika output Cell 1 menampilkan `terdeteksi diffusers: False`, klik **Runtime → Restart session**, lalu **langsung lanjutkan dari Cell 2** (tidak perlu menjalankan Cell 1 ulang).

#### Cell 2 — Muat Model AI ke GPU
```python
import gc, torch
from diffusers import QwenImage21Pipeline
from diffusers.utils import is_bitsandbytes_available

assert torch.cuda.is_available(), "GPU tidak terdeteksi!"
assert is_bitsandbytes_available(), "bitsandbytes belum terbaca! Klik Runtime -> Restart session lalu ulangi dari Cell 2."

for _v in ("pipe_enc", "pipe", "transformer", "text_encoder", "text_encoder_2"):
    globals().pop(_v, None)
gc.collect()
torch.cuda.empty_cache()

vram_gb = torch.cuda.get_device_properties(0).total_memory / (1024 ** 3)
dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
repo_id = "addlabsviral/Qwen-Image-2.1-Turbo-4bit"
MAX_BATCH_SIZE = 2 if vram_gb >= 20 else 1

print(f"GPU: {torch.cuda.get_device_name(0)} ({vram_gb:.1f} GB VRAM), dtype: {dtype}, max_batch: {MAX_BATCH_SIZE}")

if vram_gb >= 20:
    pipe = QwenImage21Pipeline.from_pretrained(repo_id, dtype=dtype, device_map="cuda")
else:
    pipe = QwenImage21Pipeline.from_pretrained(repo_id, dtype=dtype)
    pipe.enable_model_cpu_offload()
    if hasattr(pipe.vae, "enable_tiling"):
        pipe.vae.enable_tiling()

alloc_gb = torch.cuda.memory_allocated() / (1024 ** 3)
print(f"Model ready! VRAM terpakai: {alloc_gb:.2f} GB")
```

#### Cell 3 — Jalankan API Server & Cloudflare Tunnel
```python
import asyncio, base64, queue, re, requests, subprocess, threading, time
from io import BytesIO
import torch, uvicorn
from fastapi import FastAPI, HTTPException, Request
from PIL import Image, ImageOps

assert "pipe" in globals() and pipe is not None, "Model belum dimuat! Jalankan Cell 2 dulu."

# --- 1. Hentikan proses lama jika cell dijalankan ulang ---
if "tunnel_proc" in globals() and tunnel_proc is not None:
    try:
        tunnel_proc.terminate()
        tunnel_proc.wait(timeout=3)
    except Exception:
        pass
    tunnel_proc = None

if "uvicorn_server" in globals() and uvicorn_server is not None:
    uvicorn_server.should_exit = True
    if "uvicorn_thread" in globals() and uvicorn_thread is not None:
        uvicorn_thread.join(timeout=5)
    uvicorn_server = None

if "worker_stop" in globals() and worker_stop is not None:
    worker_stop.set()
    if "worker_thread" in globals() and worker_thread is not None:
        worker_thread.join(timeout=3)

# --- 2. Konfigurasi Step & Dynamic Batch Worker ---
# Ubah ke True jika ingin selalu memaksa 8 step (lebih detail & bersih, ~2x lebih lama dari 4 step)
FORCE_8_STEPS = False
DEFAULT_STEPS = 4

STEP_SIGMAS = {
    1: [1.0],
    2: [1.0, 0.704534],
    3: [1.0, 0.89508, 0.414568],
    4: [1.0, 0.926626, 0.845148, 0.414568],
    8: [1.0, 0.978453, 0.95418, 0.926626, 0.89508, 0.845148, 0.704534, 0.414568],
}

req_queue = queue.Queue()
worker_stop = threading.Event()

def _encode_result(img):
    buf = BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=95, subsampling=0)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return {
        "id": f"qwen21-{int(time.time())}",
        "object": "chat.completion",
        "choices": [{
            "index": 0,
            "message": {
                "role": "assistant",
                "content": [{"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}"}}],
            },
            "finish_reason": "stop",
        }],
    }

def _apply_steps(kw, steps):
    if FORCE_8_STEPS:
        steps = 8
    if steps in STEP_SIGMAS:
        kw["sigmas"] = STEP_SIGMAS[steps]
    else:
        kw["num_inference_steps"] = steps

def _run_single(item):
    t0 = time.time()
    kw = {
        "prompt": item["prompt"],
        "width": item["w"],
        "height": item["h"],
        "use_kv_cache": True,
        "generator": torch.Generator("cpu").manual_seed(int(time.time() * 1000) % 100000),
    }
    _apply_steps(kw, item["steps"])
    if item["img"] is not None:
        kw["image"] = item["img"]
    with torch.inference_mode():
        out = pipe(**kw).images[0]
    mode = "edit" if item["img"] is not None else "t2i"
    print(f"[Qwen-2.1-Turbo {mode}] {out.width}x{out.height} | steps={8 if FORCE_8_STEPS else item['steps']} | {time.time() - t0:.1f}s")
    return out

def _batch_worker():
    pending = None
    while not worker_stop.is_set():
        try:
            first = pending if pending is not None else req_queue.get(timeout=0.5)
            pending = None
        except queue.Empty:
            continue

        batch = [first]
        if MAX_BATCH_SIZE > 1 and first["img"] is None:
            deadline = time.time() + 0.25
            while len(batch) < MAX_BATCH_SIZE:
                rem = deadline - time.time()
                if rem <= 0:
                    break
                try:
                    nxt = req_queue.get(timeout=rem)
                except queue.Empty:
                    break
                same_shape = (nxt["w"] == first["w"] and nxt["h"] == first["h"] and nxt["steps"] == first["steps"])
                same_mode = (nxt["img"] is None)
                if same_shape and same_mode:
                    batch.append(nxt)
                else:
                    pending = nxt
                    break

        try:
            if len(batch) > 1:
                try:
                    t0 = time.time()
                    kw = {
                        "prompt": [b["prompt"] for b in batch],
                        "width": first["w"],
                        "height": first["h"],
                        "use_kv_cache": True,
                        "generator": [
                            torch.Generator("cpu").manual_seed((int(time.time() * 1000) + i) % 100000)
                            for i in range(len(batch))
                        ],
                    }
                    _apply_steps(kw, first["steps"])
                    with torch.inference_mode():
                        imgs = pipe(**kw).images
                    print(f"[Qwen-2.1-Turbo batch={len(batch)}] {first['w']}x{first['h']} | {time.time() - t0:.1f}s")
                    for item, img in zip(batch, imgs):
                        item["loop"].call_soon_threadsafe(item["fut"].set_result, _encode_result(img))
                    torch.cuda.empty_cache()
                    continue
                except Exception as batch_err:
                    print(f"[Batch fallback -> single] {batch_err}")
                    torch.cuda.empty_cache()

            for item in batch:
                try:
                    img = _run_single(item)
                    item["loop"].call_soon_threadsafe(item["fut"].set_result, _encode_result(img))
                except Exception as err:
                    print(f"[Error] {err}")
                    item["loop"].call_soon_threadsafe(item["fut"].set_exception, err)
                finally:
                    torch.cuda.empty_cache()
        except Exception as fatal_err:
            for item in batch:
                if not item["fut"].done():
                    item["loop"].call_soon_threadsafe(item["fut"].set_exception, fatal_err)

worker_thread = threading.Thread(target=_batch_worker, daemon=True)
worker_thread.start()

# --- 3. FastAPI Server ---
api = FastAPI()

@api.get("/health")
def health():
    return {
        "status": "ok",
        "model": repo_id,
        "gpu": torch.cuda.get_device_name(0),
        "max_batch": MAX_BATCH_SIZE,
        "force_8_steps": FORCE_8_STEPS,
    }

@api.post("/v1/chat/completions")
async def chat_completions(request: Request):
    body = await request.json()
    extra = body.get("extra_body") or {}
    prompts, input_img = [], None

    for msg in body.get("messages", []):
        c = msg.get("content", "")
        if isinstance(c, str):
            prompts.append(c)
        elif isinstance(c, list):
            for p in c:
                if not isinstance(p, dict):
                    continue
                if p.get("type") == "text" and p.get("text"):
                    prompts.append(p["text"])
                elif p.get("image_url"):
                    v = p["image_url"]
                    u = v.get("url") if isinstance(v, dict) else v
                    if u and u.startswith("data:image/"):
                        img_raw = Image.open(BytesIO(base64.b64decode(u.split(",", 1)[1])))
                        input_img = ImageOps.exif_transpose(img_raw).convert("RGBA")

    prompt = "\n".join(prompts).strip() or "A vibrant artistic photograph"
    w = max(256, (int(extra.get("width", 768)) // 16) * 16)
    h = max(256, (int(extra.get("height", 512)) // 16) * 16)
    steps = max(1, min(8, int(extra.get("num_inference_steps", DEFAULT_STEPS))))

    loop = asyncio.get_running_loop()
    fut = loop.create_future()
    req_queue.put({"prompt": prompt, "img": input_img, "w": w, "h": h, "steps": steps, "loop": loop, "fut": fut})
    try:
        return await fut
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc))

class _ThreadedServer(uvicorn.Server):
    def install_signal_handlers(self):
        pass

uvicorn_server = _ThreadedServer(uvicorn.Config(api, host="127.0.0.1", port=8000, log_level="warning"))
uvicorn_thread = threading.Thread(target=uvicorn_server.run, daemon=True)
uvicorn_thread.start()
time.sleep(2)

print("Local health:", requests.get("http://127.0.0.1:8000/health", timeout=5).json())

# --- 4. Cloudflare Tunnel (HTTP/2) ---
tunnel_proc = subprocess.Popen(
    ["/usr/local/bin/cloudflared", "tunnel", "--protocol", "http2", "--url", "http://127.0.0.1:8000"],
    stdout=subprocess.PIPE,
    stderr=subprocess.STDOUT,
    text=True,
)
public_url, logs = None, []
t0 = time.time()
while time.time() - t0 < 40:
    line = tunnel_proc.stdout.readline()
    if not line:
        break
    logs.append(line.rstrip())
    m = re.search(r"https://[a-zA-Z0-9-]+\.trycloudflare\.com", line)
    if m:
        public_url = m.group(0)
        break

if public_url:
    def _drain(proc):
        for _ in proc.stdout:
            pass
    threading.Thread(target=_drain, args=(tunnel_proc,), daemon=True).start()
    print("-" * 60)
    print("GPU:", torch.cuda.get_device_name(0), f"| Dynamic Batch max={MAX_BATCH_SIZE}")
    print("HEALTH URL   :", f"{public_url}/health")
    print("IMAGE_API_URL:", f"{public_url}/v1/chat/completions")
    print("-" * 60)
else:
    print("Gagal mendapatkan URL Cloudflare! Log terakhir:")
    print("\n".join(logs[-12:]))
```

4. Setelah Cell 3 berhasil, salin **`HEALTH URL`** dan **`IMAGE_API_URL`** (`https://....trycloudflare.com/...`) ke halaman setup NesaMate (`/setup.html`) lalu klik **Simpan Config Pixora**.

### 6. Struktur Direktori Penting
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

## Hasil Foto di Lapangan (Before & After)

Berikut dokumentasi pengujian **Pixora** langsung di lapangan yang menampilkan perbandingan **Before (Foto Asli)** dan **After (Hasil AI)**, beserta contoh output **Frame Photostrip AI**:

<table>
  <thead>
    <tr>
      <th align="center" width="50%">Before (Foto Asli)</th>
      <th align="center" width="50%">After (Hasil AI Pixora)</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td align="center"><img src="docs/showcase/before-1.jpg" alt="Before 1" width="100%" /></td>
      <td align="center"><img src="docs/showcase/after-1.jpg" alt="After 1" width="100%" /></td>
    </tr>
    <tr>
      <td align="center"><img src="docs/showcase/before-2.jpg" alt="Before 2" width="100%" /></td>
      <td align="center"><img src="docs/showcase/after-2.jpg" alt="After 2" width="100%" /></td>
    </tr>
    <tr>
      <td align="center"><img src="docs/showcase/before-3.jpg" alt="Before 3" width="100%" /></td>
      <td align="center"><img src="docs/showcase/after-3.jpg" alt="After 3" width="100%" /></td>
    </tr>
  </tbody>
</table>

<p align="center">
  <img src="docs/showcase/hasil-frame.jpg" alt="Hasil Frame Photostrip AI Pixora" width="240" /><br />
  <sub><b>Contoh Output Frame Photostrip AI (@Pixora)</b></sub>
</p>
