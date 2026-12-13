"""Local photobooth app with classical neural style transfer."""
import os
import random
import re
import base64
import json
import subprocess
import threading
import time
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from io import BytesIO

import requests
from requests.adapters import HTTPAdapter

from flask import Flask, jsonify, render_template, request, send_from_directory
from PIL import Image, ImageFilter, ImageFont, ImageOps
from werkzeug.utils import secure_filename

import gdrive_uploader
import ig_uploader


ROOT = os.path.dirname(os.path.abspath(__file__))


def _load_local_env():
    """Load KEY=value entries from .env without overriding process environment."""
    env_path = os.path.join(ROOT, '.env')
    if not os.path.isfile(env_path):
        return
    with open(env_path, encoding='utf-8-sig') as env_file:
        for line in env_file:
            line = line.strip()
            if not line or line.startswith('#') or '=' not in line:
                continue
            key, value = line.split('=', 1)
            os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


_load_local_env()
STYLE_DIR = os.path.join(ROOT, 'data', 'style-images')
FRAME_DIR = os.path.join(ROOT, 'frame')
JOB_DIR = '/tmp/photobooth' if os.environ.get('VERCEL') else os.path.join(ROOT, 'data', 'photobooth')
MUSIC_DIR = os.path.join(ROOT, 'music')
ALLOWED_EXTENSIONS = {'.jpg', '.jpeg', '.png', '.webp'}
STYLES = [
    {
        'id': 'vg_starry_night',
        'name': 'Starry Night',
        'frame_category': 'Eropa',
        'music_genre': 'klasik',
        'mood': 'Swirling, luminous brushstrokes',
        'prompt_desc': (
            'Vincent van Gogh Starry Night oil painting style, thick swirling impasto brushstrokes, '
            'deep cobalt blue, ultramarine, glowing golden yellow stars, and expressive post-impressionist canvas texture'
        ),
    },
    {
        'id': 'candy',
        'name': 'Candy',
        'frame_category': 'Eropa',
        'music_genre': 'jazz',
        'mood': 'Bold color and playful texture',
        'prompt_desc': (
            'vibrant pop-art Candy oil painting style, bold saturated neon magenta, electric cyan, '
            'warm orange and sunny yellow palette knife strokes, playful expressive contemporary painting'
        ),
    },
    {
        'id': 'mosaic',
        'name': 'Mosaic',
        'frame_category': 'Eropa',
        'music_genre': 'jazz',
        'mood': 'Colorful, tiled geometry',
        'prompt_desc': (
            'stained-glass Mosaic artwork style, intricate colorful geometric ceramic tiles, '
            'dark tesserae grout outlines, jewel-toned ruby, sapphire, emerald, and amber glass fragments'
        ),
    },
    {
        'id': 'udnie',
        'name': 'Udnie',
        'frame_category': 'Eropa',
        'music_genre': 'jazz',
        'mood': 'Energetic modernist shapes',
        'prompt_desc': (
            'Francis Picabia Udnie cubist abstract modernist oil painting style, dynamic overlapping '
            'geometric planes, rhythmic ribbons of crimson, ochre, slate blue, and ivory brushwork'
        ),
    },
    {
        'id': 'wave_crop',
        'name': 'The Wave',
        'frame_category': 'Eropa',
        'music_genre': 'klasik',
        'mood': 'Rolling blues and expressive lines',
        'prompt_desc': (
            'Hokusai The Great Wave off Kanagawa ukiyo-e Japanese woodblock print style, Prussian blue '
            'and indigo waves, crisp white seafoam claws, warm parchment tones, and traditional ink linework'
        ),
    },
    {
        'id': 'ben_giles',
        'name': 'Ben Giles',
        'frame_category': 'Eropa',
        'music_genre': 'jazz',
        'mood': 'Dreamlike collage colors',
        'prompt_desc': (
            'Ben Giles surreal botanical collage art style, dreamlike vintage floral cutouts, '
            'vibrant pastel blossoms, butterflies, and whimsical layered paper-art textures'
        ),
    },
    {
        'id': 'vg_la_cafe',
        'name': 'La Café',
        'frame_category': 'Eropa',
        'music_genre': 'jazz',
        'mood': 'Warm post-impressionist city light',
        'prompt_desc': (
            'Vincent van Gogh Cafe Terrace at Night oil painting style, glowing warm amber and sulfur-yellow '
            'lantern light contrasting with deep starry midnight blue cobblestones and thick post-impressionist brushwork'
        ),
    },
    {
        'id': 'flowers_crop',
        'name': 'Flowers',
        'frame_category': 'Eropa',
        'music_genre': 'klasik',
        'mood': 'Soft floral color fields',
        'prompt_desc': (
            'impressionist blooming garden oil painting style, soft pastel rose pink, lavender, '
            'sage green, and warm sunlit floral color fields with delicate painterly brushstrokes'
        ),
    },
    {
        'id': 'wayang_nusantara',
        'name': 'Wayang Nusantara',
        'frame_category': 'Nusantara',
        'music_genre': 'gamelan',
        'mood': 'Gold prada filigree and classical Nusantara heritage',
        'prompt_desc': (
            'traditional Indonesian Wayang Nusantara royal painting style, ornate Javanese Wayang Kulit '
            'and Gunungan ornamental motifs, intricate prada gold leaf filigree, warm soga brown, '
            'deep indigo, and luminous classic Nusantara heritage canvas brushwork'
        ),
    },
    {
        'id': 'tenun_nusantara',
        'name': 'Tenun Nusantara',
        'frame_category': 'Nusantara',
        'music_genre': 'gamelan',
        'mood': 'Handwoven Songket & Tenun Ikat archipelago motifs',
        'prompt_desc': (
            'traditional Indonesian Tenun Ikat and Songket Nusantara woven textile art style, '
            'intricate archipelago geometric motifs, shimmering royal gold thread, deep crimson, '
            'terracotta, and indigo handwoven fabric texture with expressive painterly detail'
        ),
    },
    {
        'id': 'cyberpunk',
        'name': 'Cyberpunk',
        'frame_category': 'Cyberpunk',
        'music_genre': 'rock',
        'mood': 'Neon futuristic glow and cybernetic night city',
        'prompt_desc': (
            'high-detail cinematic Cyberpunk 2077 digital illustration art style, glowing electric cyan and neon magenta '
            'rim lighting on hair and clothing, sleek futuristic cyberpunk techwear jacket accents, atmospheric rain-slicked '
            'neon night cityscape with glowing holographic bokeh lights in the background, crisp sharp facial features, '
            'vivid high-contrast neon palette, and rich painterly sci-fi concept-art texture'
        ),
    },
]
JOBS = {}
JOBS_LOCK = threading.Lock()
app = Flask(
    __name__,
    template_folder=os.path.join(ROOT, 'templates'),
    static_folder=os.path.join(ROOT, 'static'),
)
app.config['TEMPLATES_AUTO_RELOAD'] = True
app.config['MAX_CONTENT_LENGTH'] = 60 * 1024 * 1024
LANCZOS = getattr(Image, 'Resampling', Image).LANCZOS


def _font(size, bold=False):
    font_names = ['arialbd.ttf', 'arial.ttf'] if bold else ['arial.ttf']
    font_paths = [os.path.join(os.environ.get('WINDIR', r'C:\Windows'), 'Fonts', name)
                  for name in font_names]
    font_paths += ['/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf' if bold
                   else '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf']
    for font_path in font_paths:
        if os.path.exists(font_path):
            return ImageFont.truetype(font_path, size)
    return ImageFont.load_default()


def _cover_image(image, size):
    return ImageOps.fit(image.convert('RGB'), size, method=LANCZOS)


def _extract_three_slots_from_mask(mask, width, min_row_cov=0.25, min_slot_h=120):
    """Extract 3 bounding boxes from a boolean placeholder mask."""
    import numpy as np

    hit_rows = np.flatnonzero(mask.sum(axis=1) > width * min_row_cov)
    row_groups = []
    for y in hit_rows.tolist():
        if not row_groups or y > row_groups[-1][-1] + 1:
            row_groups.append([y])
        else:
            row_groups[-1].append(y)

    # Filter out tiny artifacts (e.g. clouds/text) when looking for the 3 large photo boxes
    big_groups = [g for g in row_groups if (g[-1] - g[0] + 1) >= min_slot_h]
    slots = []
    for rows in big_groups:
        y0, y1 = rows[0], rows[-1] + 1
        col_cov = mask[y0:y1, :].sum(axis=0) > (y1 - y0) * 0.45
        xs = np.flatnonzero(col_cov)
        if xs.size:
            slots.append((int(xs[0]), int(y0), int(xs[-1]) + 1, int(y1)))
    return slots


def _detect_frame_slots_and_masks(frame_image):
    """Detect 3 photo placeholder slots (supports green-screen, white-box, or transparent PNG frames)."""
    import numpy as np

    rgba = frame_image.convert('RGBA')
    rgba_arr = np.asarray(rgba, dtype=np.float64)
    rgb = rgba_arr[:, :, :3]
    alpha = rgba_arr[:, :, 3]
    height, width = rgb.shape[:2]

    candidates = [
        # 1. Green placeholder boxes (e.g. Eropa/1.png, Nusantara/1 (3).png)
        ((rgb[:, :, 1] > 140) & (rgb[:, :, 1] > rgb[:, :, 0] * 1.35) & (rgb[:, :, 1] > rgb[:, :, 2] * 1.2), 0.25, 100),
        # 2. Transparent cutout boxes
        (alpha < 128, 0.25, 100),
        # 3. White/off-white placeholder boxes (e.g. Nusantara/1 (1).png, Nusantara/1 (2).png)
        ((rgb[:, :, 0] > 225) & (rgb[:, :, 1] > 225) & (rgb[:, :, 2] > 225), 0.45, 150),
    ]
    for mask, min_cov, min_h in candidates:
        slots = _extract_three_slots_from_mask(mask, width, min_row_cov=min_cov, min_slot_h=min_h)
        if len(slots) == 3:
            slot_masks = [
                Image.fromarray((mask[top:bottom, left:right] * 255).astype(np.uint8), mode='L')
                for left, top, right, bottom in slots
            ]
            return slots, slot_masks
    raise RuntimeError('Frame harus memiliki tepat 3 area foto (hijau, putih, atau transparan).')


_GDRIVE_FRAME_SYNC_AT = 0.0
_GDRIVE_FRAME_SYNC_FOLDER = ''
_GDRIVE_FRAME_SYNC_LOCK = threading.Lock()
_GDRIVE_FRAME_BACKOFF_AT = 0.0


def _frame_cache_dir():
    return '/tmp/photobooth_frames' if os.environ.get('VERCEL') else os.path.join(JOB_DIR, '_frame_cache')


def _sync_gdrive_frames(force=False):
    """Best-effort sync of public frame folders from FRAME_GDRIVE_FOLDER_ID into local cache."""
    global _GDRIVE_FRAME_SYNC_AT, _GDRIVE_FRAME_SYNC_FOLDER, _GDRIVE_FRAME_BACKOFF_AT
    folder_id = os.environ.get('FRAME_GDRIVE_FOLDER_ID', '1ggcMfyKENM9E2C5curuA2XhceuaDahAA').strip()
    if not folder_id:
        return None
    cache_root = _frame_cache_dir()
    now = time.time()
    with _GDRIVE_FRAME_SYNC_LOCK:
        if not force and _GDRIVE_FRAME_SYNC_FOLDER == folder_id:
            if _GDRIVE_FRAME_SYNC_AT and (now - _GDRIVE_FRAME_SYNC_AT) < 600:
                return cache_root if os.path.isdir(cache_root) else None
            if _GDRIVE_FRAME_BACKOFF_AT and (now - _GDRIVE_FRAME_BACKOFF_AT) < 120:
                return cache_root if os.path.isdir(cache_root) else None
        try:
            root_entries = _list_gdrive_public_entries(folder_id)
            synced_any = False
            for eid, title in root_entries:
                ext = os.path.splitext(title)[1].lower()
                if ext in ALLOWED_EXTENSIONS:
                    # Direct image at root -> default category "Umum"
                    cat_dir = os.path.join(cache_root, 'Umum')
                    os.makedirs(cat_dir, exist_ok=True)
                    target = os.path.join(cat_dir, secure_filename(title) or f'{eid}{ext}')
                    if not os.path.isfile(target) or os.path.getsize(target) < 1024:
                        dl = _get_http_session().get(f'https://drive.google.com/uc?export=download&id={eid}', timeout=25)
                        if dl.ok and 'text/html' not in dl.headers.get('content-type', '').lower():
                            with open(target, 'wb') as fh:
                                fh.write(dl.content)
                    if os.path.isfile(target) and os.path.getsize(target) >= 1024:
                        synced_any = True
                else:
                    # Category subfolder (e.g. Eropa, Nusantara, Cyberpunk)
                    cat_name = re.sub(r'[\\/:*?"<>|]+', '', title).strip()
                    if not cat_name:
                        continue
                    try:
                        sub_entries = _list_gdrive_public_entries(eid)
                    except Exception:
                        continue
                    for sub_id, sub_title in sub_entries:
                        sub_ext = os.path.splitext(sub_title)[1].lower()
                        if sub_ext not in ALLOWED_EXTENSIONS:
                            continue
                        cat_dir = os.path.join(cache_root, cat_name)
                        os.makedirs(cat_dir, exist_ok=True)
                        target = os.path.join(cat_dir, secure_filename(sub_title) or f'{sub_id}{sub_ext}')
                        if not os.path.isfile(target) or os.path.getsize(target) < 1024:
                            dl = _get_http_session().get(f'https://drive.google.com/uc?export=download&id={sub_id}', timeout=25)
                            if dl.ok and 'text/html' not in dl.headers.get('content-type', '').lower():
                                with open(target, 'wb') as fh:
                                    fh.write(dl.content)
                        if os.path.isfile(target) and os.path.getsize(target) >= 1024:
                            synced_any = True
            _GDRIVE_FRAME_SYNC_FOLDER = folder_id
            if synced_any:
                _GDRIVE_FRAME_SYNC_AT = now
                _GDRIVE_FRAME_BACKOFF_AT = 0.0
                return cache_root
            _GDRIVE_FRAME_BACKOFF_AT = now
        except Exception as exc:
            _GDRIVE_FRAME_SYNC_FOLDER = folder_id
            _GDRIVE_FRAME_BACKOFF_AT = now
            print(f'[Frame Drive] Sinkronisasi folder frame dilewati (pakai folder lokal): {exc}')
        return cache_root if os.path.isdir(cache_root) else None


def _list_frames_by_category():
    """Scan synced Drive frames + local frame/<Category>/* dynamically and return dict of category -> frame metadata."""
    categories = {}
    search_roots = []
    synced_dir = _sync_gdrive_frames()
    if synced_dir and os.path.isdir(synced_dir):
        search_roots.append(synced_dir)
    if os.path.isdir(FRAME_DIR):
        search_roots.append(FRAME_DIR)

    for base_dir in search_roots:
        for entry in sorted(os.listdir(base_dir)):
            full = os.path.join(base_dir, entry)
            if not os.path.isdir(full):
                continue
            # Prefer Drive-synced category over local if already populated with same category name
            if any(k.strip().lower() == entry.strip().lower() for k in categories):
                continue
            items = []
            idx = 1
            for fname in sorted(os.listdir(full)):
                ext = os.path.splitext(fname)[1].lower()
                if ext not in ALLOWED_EXTENSIONS:
                    continue
                rel = f'{entry}/{fname}'
                items.append({
                    'id': rel,
                    'label': f'{entry} #{idx}',
                    'category': entry,
                    'url': f'/frames/{rel}',
                })
                idx += 1
            if items:
                categories[entry] = items
    return categories


def _find_frame_file(rel_path):
    """Locate a frame relative path safely in synced Drive cache first, then local FRAME_DIR."""
    norm = (rel_path or '').replace('\\', '/').lstrip('/')
    if not norm:
        return None
    for base_dir in (_frame_cache_dir(), FRAME_DIR):
        if not base_dir or not os.path.isdir(base_dir):
            continue
        candidate = os.path.abspath(os.path.join(base_dir, norm))
        if candidate.startswith(os.path.abspath(base_dir) + os.sep) and os.path.isfile(candidate):
            return candidate
    return None


def _resolve_frame_path(frame_rel_path=None, style=None):
    """Resolve a safe absolute path inside Drive cache or FRAME_DIR for the requested frame or style category."""
    frames_map = _list_frames_by_category()
    if frame_rel_path:
        found = _find_frame_file(frame_rel_path)
        if found:
            return found

    # Fallback: random frame in the style's frame_category (case-insensitive)
    cat = (style or {}).get('frame_category') if isinstance(style, dict) else None
    if cat:
        matched_items = frames_map.get(cat)
        if not matched_items:
            cat_low = cat.strip().lower()
            for key, items in frames_map.items():
                if key.strip().lower() == cat_low and items:
                    matched_items = items
                    break
        if matched_items:
            found = _find_frame_file(random.choice(matched_items)['id'])
            if found:
                return found
    for items in frames_map.values():
        if items:
            found = _find_frame_file(random.choice(items)['id'])
            if found:
                return found
    legacy = os.path.join(FRAME_DIR, '1.png')
    if os.path.isfile(legacy):
        return legacy
    raise RuntimeError('Tidak ada template frame yang ditemukan di folder frame/.')


_FRAME_TEMPLATE_CACHE = {}
_FRAME_TEMPLATE_LOCK = threading.Lock()


def _get_frame_template(frame_rel_path=None, style=None):
    """Load and cache the selected frame template, its 3 slots, and binary Pillow masks."""
    frame_path = _resolve_frame_path(frame_rel_path, style=style)
    with _FRAME_TEMPLATE_LOCK:
        cached = _FRAME_TEMPLATE_CACHE.get(frame_path)
        if cached is None:
            raw_img = Image.open(frame_path)
            slots, slot_masks = _detect_frame_slots_and_masks(raw_img)
            source_frame = raw_img.convert('RGB')
            cached = (source_frame, slots, slot_masks)
            _FRAME_TEMPLATE_CACHE[frame_path] = cached
        return cached


_AUDIO_EXTS = ('.wav', '.mp3', '.m4a', '.aac', '.ogg', '.flac')
_GDRIVE_MUSIC_CACHE = None
_GDRIVE_MUSIC_CACHE_FOLDER = ''
_GDRIVE_MUSIC_CACHE_AT = 0.0
_GDRIVE_MUSIC_LOCK = threading.Lock()


def _list_gdrive_public_entries(folder_id):
    """List (entry_id, title) inside a public Google Drive folder via embeddedfolderview."""
    import html as _html
    resp = _get_http_session().get(
        f'https://drive.google.com/embeddedfolderview?id={folder_id}#list',
        timeout=15,
    )
    resp.raise_for_status()
    raw = re.findall(r'id=["\']entry-([^"\']+)["\'].*?flip-entry-title["\']>([^<]+)<', resp.text, re.S)
    return [(eid, _html.unescape(title).strip()) for eid, title in raw]


def _fetch_random_gdrive_music(genre=None):
    """Pick and cache a random audio file from MUSIC_GDRIVE_FOLDER_ID (supports genre subfolders: gamelan, jazz, klasik, rock)."""
    global _GDRIVE_MUSIC_CACHE, _GDRIVE_MUSIC_CACHE_FOLDER, _GDRIVE_MUSIC_CACHE_AT
    folder_id = os.environ.get('MUSIC_GDRIVE_FOLDER_ID', '1pN_-aXD6dcwwu6l4_9nfEEkZ3iaX-ZQC').strip()
    if not folder_id:
        return None
    cache_dir = '/tmp/photobooth_music' if os.environ.get('VERCEL') else os.path.join(JOB_DIR, '_music_cache')
    os.makedirs(cache_dir, exist_ok=True)

    with _GDRIVE_MUSIC_LOCK:
        now = time.time()
        need_refresh = (
            _GDRIVE_MUSIC_CACHE is None
            or _GDRIVE_MUSIC_CACHE_FOLDER != folder_id
            or (now - _GDRIVE_MUSIC_CACHE_AT) > 600
        )
        if need_refresh:
            tracks = []
            try:
                root_entries = _list_gdrive_public_entries(folder_id)
                for eid, title in root_entries:
                    if title.lower().endswith(_AUDIO_EXTS):
                        tracks.append((eid, title, ''))
                    else:
                        # Subfolder genre (e.g. gamelan, jazz, klasik, rock)
                        genre_name = title.strip().lower()
                        try:
                            for sub_id, sub_title in _list_gdrive_public_entries(eid):
                                if sub_title.lower().endswith(_AUDIO_EXTS):
                                    tracks.append((sub_id, sub_title, genre_name))
                        except Exception:
                            continue
                if tracks:
                    _GDRIVE_MUSIC_CACHE = tracks
                    _GDRIVE_MUSIC_CACHE_FOLDER = folder_id
                    _GDRIVE_MUSIC_CACHE_AT = now
            except Exception as exc:
                print(f'[Music Drive] Gagal membaca folder musik Google Drive: {exc}')
        tracks = list(_GDRIVE_MUSIC_CACHE or [])

    if not tracks:
        return None

    target_genre = (genre or '').strip().lower()
    if target_genre:
        matched = [
            item for item in tracks
            if item[2] == target_genre or item[1].lower().startswith(target_genre + '_')
        ]
        if matched:
            tracks = matched

    file_id, title, _ = random.choice(tracks)
    safe_name = secure_filename(title) or f'{file_id}.wav'
    local_path = os.path.join(cache_dir, f'{file_id[:10]}_{safe_name}')
    if not os.path.isfile(local_path) or os.path.getsize(local_path) < 1024:
        try:
            dl = _get_http_session().get(
                f'https://drive.google.com/uc?export=download&id={file_id}',
                timeout=30,
            )
            dl.raise_for_status()
            if 'text/html' in dl.headers.get('content-type', '').lower():
                return None
            with open(local_path, 'wb') as out_f:
                out_f.write(dl.content)
        except Exception as exc:
            print(f'[Music Drive] Gagal mengunduh {title}: {exc}')
            return None
    return local_path


def _pick_music_path(style=None):
    target_genre = ''
    if isinstance(style, dict):
        target_genre = (style.get('music_genre') or '').strip().lower()

    if target_genre:
        # 1. Cek subfolder lokal music/<genre> terlebih dahulu (case-insensitive)
        if os.path.isdir(MUSIC_DIR):
            genre_paths = []
            for entry in os.listdir(MUSIC_DIR):
                sub_dir = os.path.join(MUSIC_DIR, entry)
                if os.path.isdir(sub_dir) and entry.strip().lower() == target_genre:
                    for folder, _, filenames in os.walk(sub_dir):
                        genre_paths.extend(
                            os.path.join(folder, name)
                            for name in filenames
                            if name.lower().endswith(_AUDIO_EXTS)
                        )
            if genre_paths:
                return random.choice(genre_paths)
        # 2. Ambil langsung sesuai genre dari folder Google Drive (misal rock untuk Cyberpunk, gamelan untuk Nusantara)
        gdrive_match = _fetch_random_gdrive_music(genre=target_genre)
        if gdrive_match:
            return gdrive_match

    # Fallback: musik lokal acak atau musik Google Drive acak
    music_paths = []
    if os.path.isdir(MUSIC_DIR):
        for folder, _, filenames in os.walk(MUSIC_DIR):
            music_paths.extend(
                os.path.join(folder, name)
                for name in filenames
                if name.lower().endswith(_AUDIO_EXTS)
            )
    if music_paths:
        return random.choice(music_paths)
    return _fetch_random_gdrive_music()


def _make_music_video(job_path, gif_path, style=None):
    if os.environ.get('MUSIC_VIDEO_ENABLED', 'true').strip().lower() not in ('1', 'true', 'yes'):
        return None
    music_path = _pick_music_path(style=style)
    if not music_path:
        return None

    try:
        import imageio_ffmpeg
    except ImportError:
        return None

    mp4_path = os.path.join(job_path, 'studio-sela-musik.mp4')
    command = [
        imageio_ffmpeg.get_ffmpeg_exe(), '-y', '-loglevel', 'error',
        '-ignore_loop', '0', '-i', gif_path,
        '-stream_loop', '-1', '-i', music_path,
        '-t', '15', '-map', '0:v:0', '-map', '1:a:0',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '24',
        '-pix_fmt', 'yuv420p', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', mp4_path,
    ]
    try:
        subprocess.run(command, check=True, capture_output=True, text=True)
    except subprocess.CalledProcessError as exc:
        detail = exc.stderr.strip() if exc.stderr else 'FFmpeg gagal membuat video.'
        raise RuntimeError('Gagal membuat MP4: {}'.format(detail[-500:])) from exc
    return mp4_path


_REMBG_SESSION = None


def _get_rembg_session():
    global _REMBG_SESSION
    if _REMBG_SESSION is None:
        os.environ['U2NET_HOME'] = os.path.join(ROOT, 'models', 'u2net')
        import rembg
        _REMBG_SESSION = rembg.new_session('u2net', providers=['CPUExecutionProvider'])
    return _REMBG_SESSION



_HTTP_SESSION = None
_HTTP_SESSION_LOCK = threading.Lock()


def _get_http_session():
    global _HTTP_SESSION
    with _HTTP_SESSION_LOCK:
        if _HTTP_SESSION is None:
            session = requests.Session()
            adapter = HTTPAdapter(pool_connections=8, pool_maxsize=8)
            session.mount('https://', adapter)
            session.mount('http://', adapter)
            _HTTP_SESSION = session
        return _HTTP_SESSION


_NESAMATE_BOOTSTRAP_CACHE = {}
_NESAMATE_BOOTSTRAP_AT = 0.0
_NESAMATE_BOOTSTRAP_LOCK = threading.Lock()
_NESAMATE_BOOTSTRAP_TTL = max(10, int(os.environ.get('NESAMATE_BOOTSTRAP_TTL', '45')))
_NESAMATE_CONFIG_KEYS = (
    'PHOTOBOOTH_ENGINE',
    'DEFAULT_AI_MODEL',
    'ENABLED_AI_MODELS',
    'BIFROST_API_URL',
    'IMAGE_API_KEY',
    'QWEN_BIFROST_MODEL',
    'BONSAI_IMAGE_MODEL',
    'IMAGE_HEALTH_URL',
    'IMAGE_API_URL',
    'COLAB_IMAGE_MODEL',
    'BONSAI_API_STEPS',
    'IMAGE_API_MODE',
    'IMAGE_API_GRID_WIDTH',
    'IMAGE_API_GRID_HEIGHT',
    'GAS_WEBHOOK_URL',
    'FRAME_GDRIVE_FOLDER_ID',
    'MUSIC_VIDEO_ENABLED',
    'MUSIC_GDRIVE_FOLDER_ID',
    'ADMIN_EMAILS',
    'ADMIN_PIN',
    'ELEVENLABS_ENABLED',
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_AUTH_URL',
    'SUPABASE_AUTH_ANON_KEY',
)


def _nesamate_config():
    api_base = os.environ.get('NESAMATE_API_BASE', '').strip().rstrip('/')
    if not api_base:
        base_url = os.environ.get('NESAMATE_BASE_URL', 'https://nesamate.vercel.app').strip().rstrip('/')
        api_base = f'{base_url}/api'
    pos_key = os.environ.get('NESAMATE_POS_KEY', '').strip()
    return api_base, pos_key


def _nesamate_fetch_bootstrap(force=False):
    """Fetch centralized Supabase & Pixora config from NesaMate GET /api/pos/bootstrap (TTL cached)."""
    global _NESAMATE_BOOTSTRAP_CACHE, _NESAMATE_BOOTSTRAP_AT
    now = time.time()
    ttl = max(10, int(os.environ.get('NESAMATE_BOOTSTRAP_TTL', str(_NESAMATE_BOOTSTRAP_TTL))))
    with _NESAMATE_BOOTSTRAP_LOCK:
        if not force and _NESAMATE_BOOTSTRAP_CACHE and (now - _NESAMATE_BOOTSTRAP_AT) < ttl:
            return dict(_NESAMATE_BOOTSTRAP_CACHE)
        api_base, pos_key = _nesamate_config()
        if not pos_key:
            return dict(_NESAMATE_BOOTSTRAP_CACHE)
        try:
            resp = _get_http_session().get(
                f'{api_base}/pos/bootstrap',
                headers={'x-pos-key': pos_key},
                timeout=8,
            )
            if resp.ok and resp.content:
                data = resp.json()
                if isinstance(data, dict):
                    raw_cfg = data.get('config') if isinstance(data.get('config'), dict) else {}
                    parsed_cfg = {}
                    for k, v in raw_cfg.items():
                        key = str(k).strip()
                        if key not in _NESAMATE_CONFIG_KEYS or v is None:
                            continue
                        val = str(v).strip()
                        if val or key == 'ADMIN_PIN':
                            parsed_cfg[key] = val

                    sb_url = (
                        data.get('supabase_url')
                        or parsed_cfg.get('SUPABASE_URL')
                        or ''
                    ).strip().rstrip('/')
                    sb_key = (
                        data.get('supabase_anon_key')
                        or parsed_cfg.get('SUPABASE_ANON_KEY')
                        or ''
                    ).strip()
                    if sb_url:
                        parsed_cfg['SUPABASE_URL'] = sb_url
                    if sb_key:
                        parsed_cfg['SUPABASE_ANON_KEY'] = sb_key

                    if parsed_cfg or (sb_url and sb_key):
                        _NESAMATE_BOOTSTRAP_CACHE = {
                            'supabase_url': sb_url,
                            'supabase_anon_key': sb_key,
                            'post_id': data.get('post_id'),
                            'config': parsed_cfg,
                            'synced': True,
                        }
                        _NESAMATE_BOOTSTRAP_AT = now
        except Exception as exc:
            print(f'[NesaMate] Bootstrap sync notice: {exc}')
        return dict(_NESAMATE_BOOTSTRAP_CACHE)


def _nesamate_send_event(visitor_id, event_type, event_id=None, score=None, duration_s=None, extra_payload=None):
    """Send started/completed activity event to NesaMate POS API server-side."""
    if visitor_id is None or visitor_id == '':
        return False
    api_base, pos_key = _nesamate_config()
    if not pos_key:
        return False
    try:
        vid = int(visitor_id)
    except (TypeError, ValueError):
        vid = visitor_id
    payload_meta = {'source': 'pixora'}
    if isinstance(extra_payload, dict):
        payload_meta.update(extra_payload)
    body = {
        'visitor_id': vid,
        'event_id': event_id or f'pixora-{vid}-{event_type}-{int(time.time() * 1000)}',
        'event_type': event_type,
        'score': score,
        'duration_s': duration_s,
        'payload': payload_meta,
    }
    try:
        resp = _get_http_session().post(
            f'{api_base}/pos/event',
            json=body,
            headers={'Content-Type': 'application/json', 'x-pos-key': pos_key},
            timeout=10,
        )
        return resp.ok
    except Exception as exc:
        print(f'[NesaMate] Gagal mengirim event {event_type}: {exc}')
        return False


def _nesamate_verify_token(token):
    """Verify NesaMate visitor token server-side and emit 'started' event automatically."""
    clean_token = (token or '').strip()
    if not clean_token:
        return {'valid': False, 'error': 'Token kosong.'}
    api_base, pos_key = _nesamate_config()
    if not pos_key:
        return {'valid': False, 'error': 'NESAMATE_POS_KEY belum diatur di server.'}
    try:
        resp = _get_http_session().post(
            f'{api_base}/pos/verify',
            json={'token': clean_token},
            headers={'Content-Type': 'application/json', 'x-pos-key': pos_key},
            timeout=10,
        )
        data = resp.json() if resp.content else {}
        if not resp.ok or not data.get('valid'):
            return {'valid': False, 'error': data.get('detail') or data.get('error') or f'Verifikasi gagal (HTTP {resp.status_code}).'}
        visitor_id = data.get('visitor_id')
        started_ok = _nesamate_send_event(
            visitor_id=visitor_id,
            event_type='started',
            event_id=f'pixora-{visitor_id}-started-{int(time.time())}',
            score=None,
            duration_s=None,
        )
        return {
            'valid': True,
            'visitor_id': visitor_id,
            'post_id': data.get('post_id'),
            'display_name': (data.get('display_name') or '').strip(),
            'email': (data.get('email') or '').strip(),
            'started_sent': started_ok,
        }
    except Exception as exc:
        return {'valid': False, 'error': f'Gagal menghubungi NesaMate: {exc}'}


def _nesamate_send_completed_event(nesamate_ctx, job_id, drive_url=None):
    """Report completed photo session back to NesaMate POS dashboard (deduplicated by event_id)."""
    if not nesamate_ctx:
        return False
    vid = nesamate_ctx.get('visitor_id')
    duration_s = nesamate_ctx.get('duration_s')
    return _nesamate_send_event(
        visitor_id=vid,
        event_type='completed',
        event_id=f'pixora-{vid}-completed-{job_id[:12]}',
        score=100,
        duration_s=int(duration_s) if duration_s else 60,
        extra_payload={'job_id': job_id, 'drive_url': drive_url or ''},
    )


def _encode_pil_data_url(image, quality=None):
    if quality is None:
        quality = int(os.environ.get('IMAGE_API_JPEG_QUALITY', '92'))
    buffer = BytesIO()
    image.convert('RGB').save(buffer, format='JPEG', quality=quality, optimize=True)
    encoded = base64.b64encode(buffer.getvalue()).decode('ascii')
    return 'data:image/jpeg;base64,' + encoded


def _enhance_portrait_detail(image):
    """Apply gentle micro-contrast sharpening so distant faces stay crisp after stylization."""
    rgb = image.convert('RGB')
    return rgb.filter(ImageFilter.UnsharpMask(radius=1.15, percent=115, threshold=3))


def _encode_image_data_url(path, max_dim=None, quality=None):
    if max_dim is None:
        max_dim = int(os.environ.get('IMAGE_API_MAX_INPUT', '384'))
    with Image.open(path) as image:
        contained = ImageOps.contain(image.convert('RGB'), (max_dim, max_dim), method=LANCZOS)
    return _encode_pil_data_url(contained, quality=quality)


def _build_ai_models():
    """Build dynamic AI model configs from live environment (synced with Admin/Supabase)."""
    _load_runtime_config()
    bifrost_url = os.environ.get('BIFROST_API_URL', 'https://bifrost.hcm-lab.id/v1/chat/completions').strip()
    colab_url = os.environ.get('IMAGE_API_URL', bifrost_url).strip()
    default_steps = int(os.environ.get('BONSAI_API_STEPS', '4'))
    return {
        'qwen_bifrost': {
            'id': 'qwen_bifrost',
            'label': 'Pixora AI',
            'display_name': 'Qwen 2.1 (Server)',
            'endpoint': bifrost_url,
            'model': os.environ.get('QWEN_BIFROST_MODEL', 'vllm/Qwen/Qwen-Image-2.1').strip(),
            'steps': default_steps,
            'guidance_scale': float(os.environ.get('QWEN_GUIDANCE_SCALE', '1.0')),
        },
        'bonsai': {
            'id': 'bonsai',
            'label': 'Pixora AI',
            'display_name': 'Bonsai 4B',
            'endpoint': bifrost_url,
            'model': os.environ.get('BONSAI_IMAGE_MODEL', 'vllm-omni/prism-ml/bonsai-image-ternary-4B-unpacked').strip(),
            'steps': int(os.environ.get('BONSAI_MODEL_STEPS', '8')),
            'guidance_scale': float(os.environ.get('BONSAI_GUIDANCE_SCALE', '1.5')),
        },
        'qwen_colab': {
            'id': 'qwen_colab',
            'label': 'Pixora AI',
            'display_name': 'Qwen Colab',
            'endpoint': colab_url,
            'model': os.environ.get('COLAB_IMAGE_MODEL', 'addlabsviral/Qwen-Image-2.1-Turbo-4bit').strip(),
            'steps': default_steps,
            'guidance_scale': 1.0,
        },
    }


_VALID_AI_MODELS = ('qwen_bifrost', 'bonsai', 'qwen_colab')


def _get_ai_visibility_config():
    raw_enabled = os.environ.get('ENABLED_AI_MODELS', 'qwen_bifrost,bonsai,qwen_colab').strip()
    enabled = [k.strip().lower() for k in raw_enabled.split(',') if k.strip().lower() in _VALID_AI_MODELS]
    if not enabled:
        enabled = list(_VALID_AI_MODELS)
    default_model = os.environ.get('DEFAULT_AI_MODEL', 'qwen_bifrost').strip().lower()
    if default_model not in _VALID_AI_MODELS:
        default_model = enabled[0]
    return default_model, enabled


def _resolve_ai_model(ai_model_key=None):
    models = _build_ai_models()
    default_model, _ = _get_ai_visibility_config()
    key = (ai_model_key or default_model).strip().lower()
    return models.get(key) or models[default_model]


def _extract_image_bytes_from_chat_result(result, session):
    content = result['choices'][0]['message']['content']
    parts = content if isinstance(content, list) else [{'type': 'text', 'text': content}]
    image_url = None
    for part in parts:
        if isinstance(part, dict) and (part.get('image_url') or part.get('image')):
            value = part.get('image_url') or part.get('image')
            image_url = value.get('url') if isinstance(value, dict) else value
            break
        text_value = part.get('text', '') if isinstance(part, dict) else ''
        if text_value.startswith(('data:image/', 'https://', 'http://')):
            image_url = text_value.strip()
            break
    if not image_url:
        raise ValueError('Response tidak berisi image_url.')
    if image_url.startswith('data:image/'):
        image_bytes = base64.b64decode(image_url.split(',', 1)[1])
    else:
        image_response = session.get(image_url, timeout=60)
        image_response.raise_for_status()
        image_bytes = image_response.content
    with Image.open(BytesIO(image_bytes)) as generated:
        generated.verify()
    return image_bytes


_API_RR_INDEX = 0
_API_RR_LOCK = threading.Lock()
_RUNTIME_CFG_LOCK = threading.Lock()
_RUNTIME_CFG_CACHE = {}
_RUNTIME_CFG_FETCHED_AT = 0.0
_RUNTIME_CFG_FILE = '/tmp/pixora_runtime_config.json' if os.environ.get('VERCEL') else os.path.join(ROOT, '.runtime_config.json')
_ADMIN_ALLOWED_KEYS = (
    'PHOTOBOOTH_ENGINE',
    'DEFAULT_AI_MODEL',
    'ENABLED_AI_MODELS',
    'BIFROST_API_URL',
    'IMAGE_API_KEY',
    'QWEN_BIFROST_MODEL',
    'BONSAI_IMAGE_MODEL',
    'IMAGE_HEALTH_URL',
    'IMAGE_API_URL',
    'COLAB_IMAGE_MODEL',
    'GAS_WEBHOOK_URL',
    'FRAME_GDRIVE_FOLDER_ID',
    'MUSIC_VIDEO_ENABLED',
    'MUSIC_GDRIVE_FOLDER_ID',
    'SUPABASE_URL',
    'SUPABASE_ANON_KEY',
    'SUPABASE_AUTH_URL',
    'SUPABASE_AUTH_ANON_KEY',
    'NESAMATE_API_BASE',
    'BONSAI_API_STEPS',
    'IMAGE_API_MODE',
    'IMAGE_API_GRID_WIDTH',
    'IMAGE_API_GRID_HEIGHT',
    'ADMIN_EMAILS',
    'ADMIN_PIN',
    'ELEVENLABS_ENABLED',
)


_AI_TOGGLE_KEYS = ('DEFAULT_AI_MODEL', 'ENABLED_AI_MODELS')
_DEFAULT_AI_PREFS_SUPABASE_URL = 'https://sxterbglnymmgonxobpk.supabase.co'
_DEFAULT_AI_PREFS_SUPABASE_ANON_KEY = 'sb_publishable_wLniC2clRroB89e4lxQrJg_BBbHX-NC'


def _make_supabase_headers(sb_url, sb_key):
    clean_url = (sb_url or '').strip().rstrip('/')
    clean_key = (sb_key or '').strip()
    if not clean_url or not clean_key:
        return None, None
    return clean_url, {
        'apikey': clean_key,
        'Authorization': f'Bearer {clean_key}',
        'Content-Type': 'application/json',
    }


def _ai_prefs_supabase_headers():
    """Dedicated Supabase (user's previous pixora_config DB) specifically for DEFAULT_AI_MODEL & ENABLED_AI_MODELS."""
    sb_url = (os.environ.get('PIXORA_AI_SUPABASE_URL') or _DEFAULT_AI_PREFS_SUPABASE_URL).strip().rstrip('/')
    sb_key = (os.environ.get('PIXORA_AI_SUPABASE_ANON_KEY') or _DEFAULT_AI_PREFS_SUPABASE_ANON_KEY).strip()
    return _make_supabase_headers(sb_url, sb_key)


def _supabase_rest_headers():
    sb_url = os.environ.get('SUPABASE_URL', '').strip().rstrip('/')
    sb_key = (os.environ.get('SUPABASE_SERVICE_ROLE_KEY') or os.environ.get('SUPABASE_ANON_KEY') or '').strip()
    return _make_supabase_headers(sb_url, sb_key)


def _fetch_supabase_config_row(sb_url, sb_headers):
    if not sb_url or not sb_headers:
        return None
    resp = _get_http_session().get(
        f'{sb_url}/rest/v1/pixora_config?id=eq.colab_api&select=config',
        headers=sb_headers,
        timeout=6,
    )
    if not resp.ok:
        return None
    rows = resp.json()
    if isinstance(rows, list) and rows and isinstance(rows[0].get('config'), dict):
        return rows[0]['config']
    return {}


def _upsert_supabase_config_row(sb_url, sb_headers, cfg_dict):
    if not sb_url or not sb_headers:
        return False, 'SUPABASE_URL atau SUPABASE_ANON_KEY kosong.'
    headers = dict(sb_headers)
    headers['Prefer'] = 'resolution=merge-duplicates'
    resp = _get_http_session().post(
        f'{sb_url}/rest/v1/pixora_config',
        headers=headers,
        json={'id': 'colab_api', 'config': cfg_dict},
        timeout=8,
    )
    if resp.ok:
        return True, None
    return False, f'HTTP {resp.status_code}: {resp.text[:260]}'


def _load_runtime_config(force=False):
    """Load centralized config from NesaMate /api/pos/bootstrap (TTL 45s), with Supabase/local/.env fallback."""
    global _RUNTIME_CFG_CACHE, _RUNTIME_CFG_FETCHED_AT
    now = time.time()
    ttl = max(10, int(os.environ.get('NESAMATE_BOOTSTRAP_TTL', str(_NESAMATE_BOOTSTRAP_TTL))))
    with _RUNTIME_CFG_LOCK:
        if not force and _RUNTIME_CFG_FETCHED_AT and (now - _RUNTIME_CFG_FETCHED_AT) < ttl:
            return dict(_RUNTIME_CFG_CACHE)

        merged = {}
        if os.path.isfile(_RUNTIME_CFG_FILE):
            try:
                with open(_RUNTIME_CFG_FILE, 'r', encoding='utf-8') as fh:
                    data = json.load(fh)
                if isinstance(data, dict):
                    merged.update({k: str(v) for k, v in data.items() if k in _ADMIN_ALLOWED_KEYS and v is not None})
            except Exception:
                pass

        # 1. Fetch centralized config + Supabase credentials from NesaMate /api/pos/bootstrap
        bootstrap = _nesamate_fetch_bootstrap(force=force)
        nesa_cfg = dict(bootstrap.get('config') or {}) if isinstance(bootstrap, dict) else {}
        if bootstrap.get('supabase_url'):
            nesa_cfg['SUPABASE_URL'] = bootstrap['supabase_url']
        if bootstrap.get('supabase_anon_key'):
            nesa_cfg['SUPABASE_ANON_KEY'] = bootstrap['supabase_anon_key']

        # Apply Supabase credentials from NesaMate (or local fallback) so optional pixora_config lookup works
        if nesa_cfg.get('SUPABASE_URL') and nesa_cfg.get('SUPABASE_ANON_KEY'):
            os.environ['SUPABASE_URL'] = nesa_cfg['SUPABASE_URL']
            os.environ['SUPABASE_ANON_KEY'] = nesa_cfg['SUPABASE_ANON_KEY']
        elif merged.get('SUPABASE_URL') and merged.get('SUPABASE_ANON_KEY'):
            os.environ['SUPABASE_URL'] = merged['SUPABASE_URL']
            os.environ['SUPABASE_ANON_KEY'] = merged['SUPABASE_ANON_KEY']

        # 2. Optional Supabase pixora_config fallback (only fills keys not overridden by NesaMate /setup.html)
        sb_url, sb_headers = _supabase_rest_headers()
        if sb_url and sb_headers:
            try:
                cfg_row = _fetch_supabase_config_row(sb_url, sb_headers)
                if isinstance(cfg_row, dict):
                    for k, v in cfg_row.items():
                        if k in _ADMIN_ALLOWED_KEYS and v is not None and str(v).strip():
                            merged[k] = str(v).strip()

                    # Follow 1-hop migration pointer if old Supabase points to a newer Supabase project
                    next_url = str(cfg_row.get('SUPABASE_URL') or '').strip().rstrip('/')
                    next_key = str(cfg_row.get('SUPABASE_ANON_KEY') or '').strip()
                    if next_url and next_key and next_url != sb_url and not bootstrap.get('supabase_url'):
                        hop_url, hop_headers = _make_supabase_headers(next_url, next_key)
                        hop_row = _fetch_supabase_config_row(hop_url, hop_headers)
                        if isinstance(hop_row, dict):
                            for k, v in hop_row.items():
                                if k in _ADMIN_ALLOWED_KEYS and v is not None and str(v).strip():
                                    merged[k] = str(v).strip()
                            merged['SUPABASE_URL'] = next_url
                            merged['SUPABASE_ANON_KEY'] = next_key
            except Exception:
                pass

        # 3. NesaMate bootstrap config takes highest precedence for all general APIs (/setup.html)
        for k, v in nesa_cfg.items():
            if k in _ADMIN_ALLOWED_KEYS and k not in _AI_TOGGLE_KEYS and (v or k == 'ADMIN_PIN'):
                merged[k] = v

        # 4. Khusus pilihan AI default & nyala/mati AI (DEFAULT_AI_MODEL, ENABLED_AI_MODELS):
        #    diambil langsung dari Supabase pixora_config milik user agar tidak tertimpa bootstrap NesaMate
        ai_sb_url, ai_sb_headers = _ai_prefs_supabase_headers()
        if ai_sb_url and ai_sb_headers:
            try:
                ai_row = _fetch_supabase_config_row(ai_sb_url, ai_sb_headers)
                if isinstance(ai_row, dict):
                    for k in _AI_TOGGLE_KEYS:
                        val = ai_row.get(k)
                        if val is not None and str(val).strip():
                            merged[k] = str(val).strip()
            except Exception as exc:
                print(f'[AI Prefs Supabase] Notice: {exc}')

        # Auto-derive IMAGE_HEALTH_URL from IMAGE_API_URL if NesaMate only set IMAGE_API_URL
        if nesa_cfg.get('IMAGE_API_URL') and not nesa_cfg.get('IMAGE_HEALTH_URL'):
            first_api = nesa_cfg['IMAGE_API_URL'].split(',')[0].strip()
            if '/v1/chat/completions' in first_api:
                merged['IMAGE_HEALTH_URL'] = first_api.split('/v1/chat/completions', 1)[0].rstrip('/') + '/health'

        for k, v in merged.items():
            if v or k == 'ADMIN_PIN':
                os.environ[k] = v
        _RUNTIME_CFG_CACHE = merged
        _RUNTIME_CFG_FETCHED_AT = now
        return dict(merged)


def _update_local_env_file(updates):
    """Persist updated KEY=value pairs into local .env file when writable."""
    env_path = os.path.join(ROOT, '.env')
    if os.environ.get('VERCEL') or not os.path.isfile(env_path):
        return False
    try:
        with open(env_path, 'r', encoding='utf-8') as fh:
            lines = fh.readlines()
        remaining = dict(updates)
        new_lines = []
        for line in lines:
            stripped = line.strip()
            if stripped and not stripped.startswith('#') and '=' in stripped:
                key = stripped.split('=', 1)[0].strip()
                if key in remaining:
                    new_lines.append(f'{key}={remaining.pop(key)}\n')
                    continue
            new_lines.append(line)
        for key, val in remaining.items():
            new_lines.append(f'{key}={val}\n')
        with open(env_path, 'w', encoding='utf-8') as fh:
            fh.writelines(new_lines)
        return True
    except OSError:
        return False


def _save_runtime_config(updates):
    """Save admin API updates to os.environ, local .env, /tmp JSON, and Supabase (if configured)."""
    global _RUNTIME_CFG_CACHE, _RUNTIME_CFG_FETCHED_AT
    clean = {k: str(v).strip() for k, v in updates.items() if k in _ADMIN_ALLOWED_KEYS and str(v).strip()}
    if not clean:
        return {'saved_env': False, 'saved_supabase': False, 'saved_tmp': False}

    # Auto-derive IMAGE_HEALTH_URL from IMAGE_API_URL if not provided
    if 'IMAGE_API_URL' in clean and 'IMAGE_HEALTH_URL' not in clean:
        first_api = clean['IMAGE_API_URL'].split(',')[0].strip()
        if '/v1/chat/completions' in first_api:
            clean['IMAGE_HEALTH_URL'] = first_api.split('/v1/chat/completions', 1)[0].rstrip('/') + '/health'

    old_sb_url, old_sb_headers = _supabase_rest_headers()

    with _RUNTIME_CFG_LOCK:
        merged = dict(_RUNTIME_CFG_CACHE)
        merged.update(clean)
        for k, v in clean.items():
            os.environ[k] = v
        # When migrating SUPABASE_URL / SUPABASE_ANON_KEY, clear stale service role key if URL changed
        if 'SUPABASE_URL' in clean and old_sb_url and clean['SUPABASE_URL'].rstrip('/') != old_sb_url:
            os.environ.pop('SUPABASE_SERVICE_ROLE_KEY', None)
        _RUNTIME_CFG_CACHE = merged
        _RUNTIME_CFG_FETCHED_AT = time.time()

    saved_tmp = False
    try:
        with open(_RUNTIME_CFG_FILE, 'w', encoding='utf-8') as fh:
            json.dump(merged, fh, indent=2)
        saved_tmp = True
    except OSError:
        pass

    saved_env = _update_local_env_file(clean)

    saved_supabase = False
    supabase_error = None
    # Simpan pilihan AI default & toggle AI (DEFAULT_AI_MODEL, ENABLED_AI_MODELS) ke Supabase pixora_config user
    ai_sb_url, ai_sb_headers = _ai_prefs_supabase_headers()
    if ai_sb_url and ai_sb_headers:
        try:
            existing_ai_row = _fetch_supabase_config_row(ai_sb_url, ai_sb_headers) or {}
            ai_payload = dict(existing_ai_row) if isinstance(existing_ai_row, dict) else {}
            for k in _AI_TOGGLE_KEYS:
                if k in merged and merged[k]:
                    ai_payload[k] = merged[k]
            saved_supabase, supabase_error = _upsert_supabase_config_row(ai_sb_url, ai_sb_headers, ai_payload)
        except Exception as exc:
            supabase_error = str(exc)

    sb_url, sb_headers = _supabase_rest_headers()
    if sb_url and sb_headers and sb_url != ai_sb_url:
        try:
            ok_other, err_other = _upsert_supabase_config_row(sb_url, sb_headers, merged)
            if ok_other:
                saved_supabase = True
            elif not saved_supabase:
                supabase_error = err_other
        except Exception as exc:
            if not saved_supabase:
                supabase_error = str(exc)

    # If migrating to a new Supabase, also write a pointer in the old Supabase so cold-start instances redirect
    if saved_supabase and old_sb_url and old_sb_headers and sb_url and old_sb_url != sb_url:
        try:
            _upsert_supabase_config_row(old_sb_url, old_sb_headers, merged)
        except Exception:
            pass

    return {
        'saved_env': saved_env,
        'saved_supabase': saved_supabase,
        'supabase_error': supabase_error,
        'saved_tmp': saved_tmp,
        'config': merged,
    }


def _get_image_api_endpoints(endpoint_override=None):
    _load_runtime_config()
    raw = endpoint_override if endpoint_override is not None else os.environ.get('IMAGE_API_URL', 'https://bifrost.hcm-lab.id/v1/chat/completions')
    endpoints = [u.strip() for u in raw.split(',') if u.strip()]
    return endpoints or ['https://bifrost.hcm-lab.id/v1/chat/completions']


def _next_image_api_endpoints(endpoint_override=None):
    """Return endpoints rotated round-robin so multiple GPUs share load with automatic failover."""
    global _API_RR_INDEX
    endpoints = _get_image_api_endpoints(endpoint_override=endpoint_override)
    if len(endpoints) == 1:
        return endpoints
    with _API_RR_LOCK:
        start = _API_RR_INDEX % len(endpoints)
        _API_RR_INDEX += 1
    return endpoints[start:] + endpoints[:start]


def _call_image_api(prompt, source_data_url, out_width, out_height, ai_model_key='qwen_bifrost', steps=None):
    """Image-to-image API call supporting 3 AI backends (Qwen Lab, Bonsai 4B, Qwen Colab) with failover."""
    _load_runtime_config()
    api_key = os.environ.get('IMAGE_API_KEY', '').strip()
    if not api_key:
        raise RuntimeError('IMAGE_API_KEY belum diisi di file .env.')
    model_cfg = _resolve_ai_model(ai_model_key)
    endpoints = _next_image_api_endpoints(endpoint_override=model_cfg.get('endpoint'))
    effective_steps = max(1, min(8, int(steps))) if steps is not None else model_cfg['steps']
    timeout = int(os.environ.get('IMAGE_API_TIMEOUT', '180'))
    session = _get_http_session()

    payload = {
        'model': model_cfg['model'],
        'messages': [{'role': 'user', 'content': [
            {'type': 'text', 'text': prompt},
            {'type': 'image_url', 'image_url': {'url': source_data_url}},
        ]}],
        'extra_body': {
            'height': out_height,
            'width': out_width,
            'num_inference_steps': effective_steps,
            'guidance_scale': model_cfg['guidance_scale'],
        },
    }
    last_exc = None
    for attempt in range(max(3, len(endpoints))):
        endpoint = endpoints[attempt % len(endpoints)]
        try:
            response = session.post(
                endpoint,
                json=payload,
                headers={'Content-Type': 'application/json', 'x-api-key': api_key},
                timeout=timeout,
            )
            response.raise_for_status()
            return _extract_image_bytes_from_chat_result(response.json(), session)
        except requests.HTTPError as exc:
            code = exc.response.status_code if exc.response is not None else 0
            detail = exc.response.text[:600] if exc.response is not None else str(exc)
            last_exc = RuntimeError('Pixora AI HTTP {}: {}'.format(code or 'Error', detail))
            if (code in (502, 503, 504) or len(endpoints) > 1) and attempt < max(3, len(endpoints)) - 1:
                time.sleep(1.0 * (attempt + 1))
                continue
            break
        except (requests.RequestException, ValueError, KeyError) as exc:
            last_exc = RuntimeError('Pixora AI gagal: {}'.format(exc))
            if attempt < max(3, len(endpoints)) - 1:
                time.sleep(1.0 * (attempt + 1))
                continue
            break
    raise last_exc or RuntimeError('Gagal memanggil server Pixora AI.')


def _style_desc(style):
    return style.get('prompt_desc') or '{} ({})'.format(style['name'], style.get('mood', style['name']))


def _generate_image_via_api(image_path, style, output_path, ai_model_key='bonsai', steps=None):
    out_width = int(os.environ.get('IMAGE_API_WIDTH', '1024'))
    out_height = int(os.environ.get('IMAGE_API_HEIGHT', '768'))
    with Image.open(image_path) as src:
        source_data_url = _encode_pil_data_url(_cover_image(src, (out_width, out_height)))
    prompt = (
        'Transform this photograph into a vibrant {}. '
        'Repaint the entire image—including the subject, clothing, and background—with rich artistic brushwork, '
        'color palette, and surface texture while strictly preserving the person\'s exact face, identity, pose, and composition. '
        'Keep every person\'s facial features (eyes, eyebrows, nose, mouth, glasses, and expression) sharp, clear, and recognizable '
        'even when subjects are small or far from the camera, with fine crisp details.'
    ).format(_style_desc(style))
    image_bytes = _call_image_api(prompt, source_data_url, out_width, out_height, ai_model_key=ai_model_key, steps=steps)
    with Image.open(BytesIO(image_bytes)) as rendered:
        _enhance_portrait_detail(rendered).save(output_path, format='PNG')


def _generate_batch_grid_via_api(image_paths, style, output_paths, ai_model_key='bonsai', steps=None):
    """Combine up to 6 photos into a single 3x2 grid for 1 AI render, then split back."""
    count = len(image_paths)
    if count == 0 or count > 6:
        raise ValueError('Grid batch hanya mendukung 1 sampai 6 foto.')

    grid_w = int(os.environ.get('IMAGE_API_GRID_WIDTH', '1152'))
    grid_h = int(os.environ.get('IMAGE_API_GRID_HEIGHT', '768'))
    cols = 3
    rows = 2 if count > 3 else 1
    pad = 8
    tile_w = (grid_w - pad * (cols + 1)) // cols
    tile_h = (grid_h - pad * (rows + 1)) // rows
    pad_x = max(4, (grid_w - tile_w * cols) // (cols + 1))
    pad_y = max(4, (grid_h - tile_h * rows) // (rows + 1))

    grid_img = Image.new('RGB', (grid_w, grid_h), (255, 255, 255))
    boxes = []
    for idx, image_path in enumerate(image_paths):
        col = idx % cols
        row = idx // cols
        x0 = pad_x + col * (tile_w + pad_x)
        y0 = pad_y + row * (tile_h + pad_y)
        with Image.open(image_path) as src:
            tile = _cover_image(src, (tile_w, tile_h))
        grid_img.paste(tile, (x0, y0))
        boxes.append((x0, y0, x0 + tile_w, y0 + tile_h))

    source_data_url = _encode_pil_data_url(grid_img)
    prompt = (
        'Transform this 3x2 photo grid collage into a vibrant {} while strictly preserving every subject, '
        'person, face, pose, and white grid border of all {} panels. Repaint all {} photos with rich artistic '
        'brushwork, colors, and surface textures without shifting or merging the panels. '
        'Keep every person\'s facial features (eyes, eyebrows, nose, mouth, glasses, and expression) sharp, clear, and '
        'clearly recognizable even for smaller or distant subjects, with fine crisp details.'
    ).format(_style_desc(style), count, count)

    image_bytes = _call_image_api(prompt, source_data_url, grid_w, grid_h, ai_model_key=ai_model_key, steps=steps)
    with Image.open(BytesIO(image_bytes)) as rendered:
        rendered_rgb = rendered.convert('RGB')
        if rendered_rgb.size != (grid_w, grid_h):
            rendered_rgb = rendered_rgb.resize((grid_w, grid_h), resample=LANCZOS)

    inset = 4
    for (x0, y0, x1, y1), output_path in zip(boxes, output_paths):
        crop_box = (x0 + inset, y0 + inset, max(x0 + inset + 1, x1 - inset), max(y0 + inset + 1, y1 - inset))
        _enhance_portrait_detail(rendered_rgb.crop(crop_box)).save(output_path, format='PNG')


def _precompute_subject_masks(original_paths, selected_indices, frame_rel_path=None, style=None):
    """Compute rembg alpha masks for selected slots on CPU while cloud rendering runs."""
    try:
        import rembg
    except ImportError:
        return None

    _, slots, _ = _get_frame_template(frame_rel_path=frame_rel_path, style=style)
    rembg_sess = _get_rembg_session()
    masks = {}
    for photo_index, (left, top, right, bottom) in zip(selected_indices, slots):
        slot_size = (right - left, bottom - top)
        orig_photo = _cover_image(Image.open(original_paths[photo_index]), slot_size)
        orig_cutout = rembg.remove(orig_photo, session=rembg_sess)
        masks[photo_index] = orig_cutout.split()[-1]
    return masks


def _make_story_1080x1920(frame_img):
    """Compose a 1080x1920 mobile Story image with a blurred version of the frame as background."""
    target_w, target_h = 1080, 1920
    rgb_frame = frame_img.convert('RGB')
    bg = ImageOps.fit(rgb_frame, (target_w, target_h), method=LANCZOS)
    bg = bg.filter(ImageFilter.GaussianBlur(radius=34))
    dark_overlay = Image.new('RGB', (target_w, target_h), (18, 18, 18))
    canvas = Image.blend(bg, dark_overlay, alpha=0.22)

    fg = ImageOps.contain(rgb_frame, (target_w - 96, target_h - 160), method=LANCZOS)
    paste_x = (target_w - fg.width) // 2
    paste_y = (target_h - fg.height) // 2
    canvas.paste(fg, (paste_x, paste_y))
    return canvas


def _make_outputs(job_path, original_paths, styled_paths, selected_indices, guest_name, style=None, precomputed_masks=None, frame_rel_path=None):
    # Show each original immediately before its stylized result, in capture order.
    gif_paths = [path for pair in zip(original_paths, styled_paths) for path in pair]
    gif_frames = [_cover_image(Image.open(path), (640, 480)) for path in gif_paths]
    gif_path = os.path.join(job_path, 'studio-sela-loop.gif')
    gif_frames[0].save(gif_path, save_all=True, append_images=gif_frames[1:],
                       duration=650, loop=0, optimize=True)
    mp4_path = _make_music_video(job_path, gif_path, style=style)

    source_frame, slots, slot_masks = _get_frame_template(frame_rel_path=frame_rel_path, style=style)

    # 1. Frame dengan Background (foto hasil style AI)
    frame_bg = source_frame.copy()
    for photo_index, (left, top, right, bottom), mask_img in zip(selected_indices, slots, slot_masks):
        photo = _cover_image(Image.open(styled_paths[photo_index]),
                             (right - left, bottom - top))
        frame_bg.paste(photo, (left, top), mask_img)
    jpg_bg_path = os.path.join(job_path, 'studio-sela-frame.jpg')
    frame_bg.save(jpg_bg_path, quality=94, optimize=True)

    # 1b. Frame dengan Foto Original (tanpa ubah style — khusus masuk Google Drive & ZIP, tidak tampil di UI output)
    frame_orig = source_frame.copy()
    for photo_index, (left, top, right, bottom), mask_img in zip(selected_indices, slots, slot_masks):
        orig_photo = _cover_image(Image.open(original_paths[photo_index]),
                                  (right - left, bottom - top))
        frame_orig.paste(orig_photo, (left, top), mask_img)
    jpg_orig_path = os.path.join(job_path, 'studio-sela-frame-original.jpg')
    frame_orig.save(jpg_orig_path, quality=94, optimize=True)

    # 1c. Versi Share Story 1080x1920 (ukuran HP) dengan background blur dari frame
    story_img = _make_story_1080x1920(frame_bg)
    story_path = os.path.join(job_path, 'studio-sela-story.jpg')
    story_img.save(story_path, quality=94, optimize=True)

    # 2. Frame latar tema (background foto subjek dihapus & diganti latar tema yang dipilih)
    jpg_nobg_path = None
    try:
        import rembg
        rembg_sess = _get_rembg_session()
    except ImportError:
        rembg = None
        rembg_sess = None

    if rembg is not None:
        theme_bg_img = None
        if style and isinstance(style, dict) and style.get('file'):
            style_img_path = os.path.join(STYLE_DIR, style['file'])
            if os.path.isfile(style_img_path):
                try:
                    theme_bg_img = Image.open(style_img_path).convert('RGB')
                except Exception:
                    theme_bg_img = None

        frame_nobg = source_frame.copy()
        for photo_index, (left, top, right, bottom), mask_img in zip(selected_indices, slots, slot_masks):
            slot_w, slot_h = right - left, bottom - top

            # Siapkan latar belakang tema yang dipilih (atau latar bersih jika tema belum termuat)
            if theme_bg_img is not None:
                slot_img = _cover_image(theme_bg_img, (slot_w, slot_h))
            else:
                slot_img = Image.new('RGB', (slot_w, slot_h), (255, 255, 255))

            styled_photo = _cover_image(Image.open(styled_paths[photo_index]), (slot_w, slot_h))

            # Deteksi subjek dari foto asli agar potongan tepi rambut & tubuh sangat presisi
            try:
                if precomputed_masks and photo_index in precomputed_masks:
                    alpha_mask = precomputed_masks[photo_index]
                else:
                    orig_photo = _cover_image(Image.open(original_paths[photo_index]), (slot_w, slot_h))
                    orig_cutout = rembg.remove(orig_photo, session=rembg_sess)
                    alpha_mask = orig_cutout.split()[-1]
                styled_cutout = styled_photo.convert('RGBA')
                styled_cutout.putalpha(alpha_mask)
            except Exception:
                styled_cutout = rembg.remove(styled_photo, session=rembg_sess)

            # Tempelkan subjek di atas latar belakang tema yang dipilih
            slot_img.paste(styled_cutout, (0, 0), styled_cutout)
            frame_nobg.paste(slot_img, (left, top), mask_img)
        jpg_nobg_path = os.path.join(job_path, 'studio-sela-frame-nobg.jpg')
        frame_nobg.save(jpg_nobg_path, quality=94, optimize=True)

    # Package GIF, music video, kedua frame JPG, dan seluruh foto ke file ZIP
    zip_path = os.path.join(job_path, 'studio-sela-semua-karya.zip')
    with zipfile.ZipFile(zip_path, 'w', compression=zipfile.ZIP_DEFLATED) as zipf:
        zipf.write(gif_path, arcname='studio-sela-loop.gif')
        if mp4_path and os.path.isfile(mp4_path):
            zipf.write(mp4_path, arcname='studio-sela-musik.mp4')
        zipf.write(jpg_bg_path, arcname='studio-sela-frame-dengan-bg.jpg')
        if os.path.isfile(jpg_orig_path):
            zipf.write(jpg_orig_path, arcname='studio-sela-frame-original.jpg')
        if story_path and os.path.isfile(story_path):
            zipf.write(story_path, arcname='studio-sela-story-1080x1920.jpg')
        if jpg_nobg_path and os.path.isfile(jpg_nobg_path):
            zipf.write(jpg_nobg_path, arcname='studio-sela-frame-latar-tema.jpg')
        # 5 foto asli
        for idx, orig_path in enumerate(original_paths):
            ext = os.path.splitext(orig_path)[1] or '.jpg'
            zipf.write(orig_path, arcname=f'foto_asli_{idx + 1:02d}{ext}')
        # 5 foto hasil style (3 foto dengan frame dan 2 foto tanpa frame)
        for idx, st_path in enumerate(styled_paths):
            ext = os.path.splitext(st_path)[1] or '.jpg'
            in_frame = "dengan_frame" if idx in selected_indices else "tanpa_frame"
            zipf.write(st_path, arcname=f'foto_style_{idx + 1:02d}_{in_frame}{ext}')

    return gif_path, mp4_path, jpg_bg_path, jpg_nobg_path, story_path, zip_path


def run_job(job_id, image_paths, selected_indices, style, guest_name, guest_email=None, ai_model_key='bonsai', steps=None, nesamate_ctx=None, frame_rel_path=None):
    _load_runtime_config()
    job_path = os.path.join(JOB_DIR, job_id)
    processed_dir = os.path.join(job_path, 'processed')
    os.makedirs(processed_dir, exist_ok=True)
    model_cfg = _resolve_ai_model(ai_model_key)
    ai_label = model_cfg['label']
    try:
        styled_paths = []
        precomputed_masks = None
        engine = os.environ.get('PHOTOBOOTH_ENGINE', 'bonsai').strip().lower()
        if engine in ('bonsai', 'qwen', 'gemini', 'colab'):
            total = len(image_paths)
            styled_paths = [os.path.join(processed_dir, 'portrait_{:02d}.png'.format(i + 1)) for i in range(total)]
            api_mode = os.environ.get('IMAGE_API_MODE', 'grid').strip().lower()
            if api_mode == 'grid' and 1 <= total <= 6:
                _update_progress(job_id, 'Mengirim {} foto sekaligus ke {}...'.format(total, ai_label), 15)
                with ThreadPoolExecutor(max_workers=2) as executor:
                    mask_future = executor.submit(_precompute_subject_masks, image_paths, selected_indices, frame_rel_path, style)
                    grid_future = executor.submit(
                        _generate_batch_grid_via_api, image_paths, style, styled_paths, model_cfg['id'], steps
                    )
                    grid_future.result()
                    _update_progress(job_id, '{} selesai! Memisahkan 5 foto hasil...'.format(ai_label), 90)
                    try:
                        precomputed_masks = mask_future.result()
                    except Exception:
                        precomputed_masks = None
            else:
                styled_paths = [None] * total
                max_workers = max(1, min(total, int(os.environ.get('IMAGE_API_WORKERS', '2'))))
                _update_progress(job_id, 'Mengirim foto ke {} (1/{})...'.format(ai_label, total), 10)
                completed = 0
                with ThreadPoolExecutor(max_workers=max_workers + 1) as executor:
                    mask_future = executor.submit(_precompute_subject_masks, image_paths, selected_indices, frame_rel_path, style)
                    future_to_idx = {}
                    for index, image_path in enumerate(image_paths):
                        output_path = os.path.join(processed_dir, 'portrait_{:02d}.png'.format(index + 1))
                        fut = executor.submit(
                            _generate_image_via_api, image_path, style, output_path, model_cfg['id'], steps
                        )
                        future_to_idx[fut] = (index, output_path)
                    for fut in as_completed(future_to_idx):
                        idx, out_path = future_to_idx[fut]
                        fut.result()
                        styled_paths[idx] = out_path
                        completed += 1
                        _update_progress(
                            job_id,
                            '{} selesai mengolah {} dari {} foto'.format(ai_label, completed, total),
                            10 + int(84 * completed / total),
                        )
                    try:
                        precomputed_masks = mask_future.result()
                    except Exception:
                        precomputed_masks = None
        elif engine == 'gatys_cpu':
            import neural_style_transfer as nst
            for index, image_path in enumerate(image_paths):
                config = {
                    'content_img_name': os.path.basename(image_path),
                    'style_img_name': style['file'],
                    'content_images_dir': os.path.dirname(image_path),
                    'style_images_dir': STYLE_DIR,
                    'output_img_dir': processed_dir,
                    'img_format': (4, '.jpg'),
                    'height': int(os.environ.get('NST_HEIGHT', '320')),
                    'content_weight': float(os.environ.get('NST_CONTENT_WEIGHT', '100000')),
                    'style_weight': float(os.environ.get('NST_STYLE_WEIGHT', '30000')),
                    'tv_weight': 1.0,
                    'optimizer': 'lbfgs',
                    'model': 'vgg19',
                    'init_method': 'content',
                    'saving_freq': -1,
                    'iterations': int(os.environ.get('NST_ITERATIONS', '200')),
                    'device': 'cpu',
                    'progress_callback': lambda phase, pct, idx=index: _update_progress(
                        job_id, 'Foto {} dari 5 · {}'.format(idx + 1, phase),
                        8 + int(86 * (idx + pct / 100.0) / 5)),
                }
                result_dir = nst.neural_style_transfer(config)
                result_names = sorted(name for name in os.listdir(result_dir)
                                      if name.lower().endswith(('.jpg', '.jpeg', '.png')))
                if not result_names:
                    raise RuntimeError('Foto {} selesai tanpa menghasilkan gambar.'.format(index + 1))
                output_path = os.path.join(processed_dir, 'portrait_{:02d}.jpg'.format(index + 1))
                with Image.open(os.path.join(result_dir, result_names[-1])) as result_image:
                    result_image.convert('RGB').save(output_path, quality=94, optimize=True)
                styled_paths.append(output_path)
                _update_progress(job_id, 'Foto {} dari 5 selesai diproses'.format(index + 1),
                                 8 + int(86 * (index + 1) / 5))
        else:
            raise RuntimeError('PHOTOBOOTH_ENGINE harus gatys_cpu atau qwen.')

        _update_progress(job_id, 'Menyusun GIF, MP4 musik, frame foto, dan paket unduhan...', 95)
        gif_path, mp4_path, jpg_bg_path, jpg_nobg_path, story_path, zip_path = _make_outputs(
            job_path, image_paths, styled_paths, selected_indices, guest_name,
            style=style, precomputed_masks=precomputed_masks, frame_rel_path=frame_rel_path,
        )
        done_payload = {
            'status': 'done',
            'gif': 'studio-sela-loop.gif',
            'frame': 'studio-sela-frame.jpg',
            'story': 'studio-sela-story.jpg',
            'zip': 'studio-sela-semua-karya.zip',
            'guest_name': guest_name,
            'guest_email': guest_email or '',
            'progress': 100,
            'phase': 'Selesai',
        }
        if mp4_path and os.path.isfile(mp4_path):
            done_payload['mp4'] = 'studio-sela-musik.mp4'
        if jpg_nobg_path and os.path.isfile(jpg_nobg_path):
            done_payload['frame_nobg'] = 'studio-sela-frame-nobg.jpg'

        if (guest_email and '@' in guest_email) or os.environ.get('GAS_WEBHOOK_URL', '').strip():
            _update_progress(job_id, 'Mengunggah ke Google Drive & menyiapkan QR Code...', 98)
            drive_res = gdrive_uploader.upload_job_to_drive(
                job_id, job_path, guest_name, guest_email=guest_email
            )
            if drive_res.get('success'):
                done_payload['drive_url'] = drive_res['drive_url']
                done_payload['qr_base64'] = drive_res['qr_base64']
                done_payload['email_sent'] = drive_res.get('email_sent', False)
                done_payload['email_sent_to'] = drive_res.get('email_sent_to')

        if nesamate_ctx:
            done_payload['nesamate_reported'] = _nesamate_send_completed_event(
                nesamate_ctx, job_id, drive_url=done_payload.get('drive_url')
            )

        with JOBS_LOCK:
            JOBS[job_id].update(done_payload)
    except Exception as exc:
        with JOBS_LOCK:
            JOBS[job_id].update(status='error', error=str(exc))


def _update_progress(job_id, phase, pct):
    with JOBS_LOCK:
        if job_id in JOBS and JOBS[job_id].get('status') == 'processing':
            JOBS[job_id].update(progress=int(min(99, max(0, pct))), phase=phase)


def _allowed_admin_emails():
    raw = os.environ.get('ADMIN_EMAILS', 'putrasatriositumeang@gmail.com,putrasatrio940@gmail.com')
    return [e.strip().lower() for e in raw.split(',') if e.strip()]


def _is_authorized_admin_request():
    _load_runtime_config()
    allowed = _allowed_admin_emails()
    if not allowed:
        return True
    caller = (request.headers.get('x-admin-email') or '').strip().lower()
    return caller in allowed


@app.get('/')
def index():
    _load_runtime_config()
    bootstrap = _nesamate_fetch_bootstrap()
    # Prioritas Login DB: NesaMate /api/pos/bootstrap (auto-sync dari setup.html) -> SUPABASE_AUTH_URL -> .env SUPABASE_URL
    auth_sb_url = (
        bootstrap.get('supabase_url')
        or os.environ.get('SUPABASE_AUTH_URL')
        or os.environ.get('SUPABASE_URL')
        or ''
    ).strip()
    auth_sb_key = (
        bootstrap.get('supabase_anon_key')
        or os.environ.get('SUPABASE_AUTH_ANON_KEY')
        or os.environ.get('SUPABASE_ANON_KEY')
        or ''
    ).strip()
    default_ai_model, enabled_ai_models = _get_ai_visibility_config()
    el_ready = os.environ.get('ELEVENLABS_ENABLED', 'true').strip().lower() != 'false'
    return render_template(
        'photobooth.html',
        styles=STYLES,
        frames_by_category=_list_frames_by_category(),
        supabase_url=auth_sb_url,
        supabase_anon_key=auth_sb_key,
        admin_emails=_allowed_admin_emails(),
        default_ai_model=default_ai_model,
        enabled_ai_models=enabled_ai_models,
        elevenlabs_ready=el_ready,
    )


@app.get('/api/nesamate/bootstrap')
def nesamate_bootstrap_proxy():
    _load_runtime_config(force=True)
    data = _nesamate_fetch_bootstrap()
    return jsonify({
        'synced': bool(data.get('synced')),
        'supabase_url': data.get('supabase_url', ''),
        'supabase_anon_key': data.get('supabase_anon_key', ''),
        'config_keys': sorted(list((data.get('config') or {}).keys())),
    })


@app.get('/api/admin/config')
def admin_get_config():
    if not _is_authorized_admin_request():
        return jsonify(ok=False, error='Akses khusus admin.'), 403
    _load_runtime_config(force=True)
    sb_url, _ = _supabase_rest_headers()
    default_ai_model, enabled_ai_models = _get_ai_visibility_config()
    return jsonify({
        'PHOTOBOOTH_ENGINE': os.environ.get('PHOTOBOOTH_ENGINE', 'qwen').strip().lower(),
        'DEFAULT_AI_MODEL': default_ai_model,
        'ENABLED_AI_MODELS': ','.join(enabled_ai_models),
        'BIFROST_API_URL': os.environ.get('BIFROST_API_URL', 'https://bifrost.hcm-lab.id/v1/chat/completions').strip(),
        'IMAGE_API_KEY': os.environ.get('IMAGE_API_KEY', '').strip(),
        'QWEN_BIFROST_MODEL': os.environ.get('QWEN_BIFROST_MODEL', 'vllm/Qwen/Qwen-Image-2.1').strip(),
        'BONSAI_IMAGE_MODEL': os.environ.get('BONSAI_IMAGE_MODEL', 'vllm-omni/prism-ml/bonsai-image-ternary-4B-unpacked').strip(),
        'IMAGE_HEALTH_URL': os.environ.get('IMAGE_HEALTH_URL', '').strip(),
        'IMAGE_API_URL': os.environ.get('IMAGE_API_URL', '').strip(),
        'COLAB_IMAGE_MODEL': os.environ.get('COLAB_IMAGE_MODEL', 'addlabsviral/Qwen-Image-2.1-Turbo-4bit').strip(),
        'GAS_WEBHOOK_URL': os.environ.get('GAS_WEBHOOK_URL', '').strip(),
        'MUSIC_VIDEO_ENABLED': os.environ.get('MUSIC_VIDEO_ENABLED', 'true').strip().lower(),
        'MUSIC_GDRIVE_FOLDER_ID': os.environ.get('MUSIC_GDRIVE_FOLDER_ID', '').strip(),
        'SUPABASE_URL': os.environ.get('SUPABASE_URL', '').strip(),
        'SUPABASE_ANON_KEY': os.environ.get('SUPABASE_ANON_KEY', '').strip(),
        'SUPABASE_AUTH_URL': (os.environ.get('SUPABASE_AUTH_URL') or os.environ.get('SUPABASE_URL') or '').strip(),
        'SUPABASE_AUTH_ANON_KEY': (os.environ.get('SUPABASE_AUTH_ANON_KEY') or os.environ.get('SUPABASE_ANON_KEY') or '').strip(),
        'NESAMATE_API_BASE': os.environ.get('NESAMATE_API_BASE', 'https://nesamate.vercel.app/api').strip(),
        'BONSAI_API_STEPS': os.environ.get('BONSAI_API_STEPS', '4').strip(),
        'IMAGE_API_MODE': os.environ.get('IMAGE_API_MODE', 'grid').strip().lower(),
        'IMAGE_API_GRID_WIDTH': os.environ.get('IMAGE_API_GRID_WIDTH', '1152').strip(),
        'IMAGE_API_GRID_HEIGHT': os.environ.get('IMAGE_API_GRID_HEIGHT', '768').strip(),
        'ELEVENLABS_ENABLED': os.environ.get('ELEVENLABS_ENABLED', 'true').strip().lower(),
        'is_vercel': bool(os.environ.get('VERCEL')),
        'supabase_configured': bool(sb_url),
        'nesamate_synced': bool(_NESAMATE_BOOTSTRAP_CACHE.get('synced')),
        'pin_required': bool(os.environ.get('ADMIN_PIN', '').strip()),
    })


@app.post('/api/admin/config')
def admin_set_config():
    if not _is_authorized_admin_request():
        return jsonify(ok=False, error='Akses khusus admin.'), 403
    body = request.get_json(silent=True) or {}
    expected_pin = os.environ.get('ADMIN_PIN', '').strip()
    if expected_pin and str(body.get('pin', '')).strip() != expected_pin:
        return jsonify(ok=False, error='PIN Admin salah.'), 403
    updates = {k: body.get(k) for k in _ADMIN_ALLOWED_KEYS if body.get(k) is not None and str(body.get(k)).strip()}
    if not updates:
        return jsonify(ok=False, error='Tidak ada perubahan konfigurasi.'), 400
    res = _save_runtime_config(updates)
    return jsonify(ok=True, **res)


@app.post('/api/admin/migrate-supabase')
def admin_migrate_supabase():
    """Verify a new Supabase project (pixora_config table), migrate all API configs, and connect to it."""
    if not _is_authorized_admin_request():
        return jsonify(ok=False, error='Akses khusus admin.'), 403
    body = request.get_json(silent=True) or {}
    expected_pin = os.environ.get('ADMIN_PIN', '').strip()
    if expected_pin and str(body.get('pin', '')).strip() != expected_pin:
        return jsonify(ok=False, error='PIN Admin salah.'), 403

    new_url = (body.get('SUPABASE_URL') or '').strip().rstrip('/')
    new_key = (body.get('SUPABASE_ANON_KEY') or '').strip()
    if not new_url.startswith('https://') or not new_key:
        return jsonify(ok=False, error='Isi SUPABASE_URL (https://...) dan SUPABASE_ANON_KEY terlebih dahulu.'), 400

    # 1. Test connection & verify pixora_config table exists on the new Supabase
    sb_url, sb_headers = _make_supabase_headers(new_url, new_key)
    try:
        test_resp = _get_http_session().get(
            f'{sb_url}/rest/v1/pixora_config?id=eq.colab_api&select=id,config',
            headers=sb_headers,
            timeout=8,
        )
    except Exception as exc:
        return jsonify(ok=False, error=f'Gagal menghubungi Supabase baru: {exc}'), 502

    if not test_resp.ok:
        detail = test_resp.text[:260]
        if test_resp.status_code in (404, 400) or 'pixora_config' in detail or 'PGRST205' in detail:
            return jsonify(
                ok=False,
                error='Tabel public.pixora_config belum dibuat di Supabase baru. Jalankan SQL create table pixora_config dulu di SQL Editor Supabase baru.',
            ), 400
        return jsonify(ok=False, error=f'Supabase baru menolak koneksi (HTTP {test_resp.status_code}): {detail}'), 502

    # 2. Merge existing config on new Supabase (if any) + current active APIs + form values
    current_cfg = _load_runtime_config()
    updates = dict(current_cfg)
    try:
        rows = test_resp.json()
        if isinstance(rows, list) and rows and isinstance(rows[0].get('config'), dict):
            for k, v in rows[0]['config'].items():
                if k in _ADMIN_ALLOWED_KEYS and v is not None and str(v).strip() and k not in updates:
                    updates[k] = str(v).strip()
    except Exception:
        pass

    for k in _ADMIN_ALLOWED_KEYS:
        if body.get(k) is not None and str(body.get(k)).strip():
            updates[k] = str(body.get(k)).strip()
    updates['SUPABASE_URL'] = new_url
    updates['SUPABASE_ANON_KEY'] = new_key

    # 3. Save to new Supabase, pointer on old Supabase, local .env, and runtime memory
    res = _save_runtime_config(updates)
    if not res.get('saved_supabase'):
        return jsonify(
            ok=False,
            error=f'Gagal menulis ke tabel pixora_config di Supabase baru ({res.get("supabase_error") or "cek RLS policy"}).',
        ), 502

    return jsonify(
        ok=True,
        migrated=True,
        supabase_url=new_url,
        saved_env=res.get('saved_env', False),
        saved_supabase=True,
        synced_keys=len(res.get('config') or {}),
        config=res.get('config') or {},
    )


# ---------------------------------------------------------------------------
# ElevenLabs Text-to-Speech (Perintah Suara Tiap Section + Cache Hemat Kuota)
# ---------------------------------------------------------------------------

_TTS_SECTION_PROMPTS = {
    'welcome': 'Halo! Selamat datang di Pixora. Silakan masukkan namamu dengan bahasa isyarat SIBI atau keyboard, lalu acungkan jempol atau klik Done untuk melanjutkan.',
    'style': 'Sekarang atur posisimu di depan kamera, lalu pilih gaya lukisan favoritmu di sebelah kanan untuk mulai berfoto.',
    'picker': 'Sekarang pilih tiga foto terbaikmu untuk dicetak ke frame, lalu klik lanjutkan atau acungkan jempol.',
    'processing': 'Sebentar ya, AI sedang melukis ulang fotomu menjadi karya seni. Mohon tunggu sejenak.',
    'result': 'Karyamu sudah siap! Kamu bisa scan QR Google Drive di samping frame, atau acungkan jempol untuk kembali ke halaman awal.',
}
_TTS_MEM_CACHE = {}
_TTS_CACHE_DIR = os.path.join('/tmp' if os.environ.get('VERCEL') else ROOT, '.tts_cache')


@app.post('/api/tts')
def api_elevenlabs_tts():
    import hashlib
    from flask import Response
    _load_runtime_config()
    body = request.get_json(silent=True) or {}
    is_admin_test = bool(body.get('test')) and _is_authorized_admin_request()

    enabled = os.environ.get('ELEVENLABS_ENABLED', 'true').strip().lower() != 'false'
    api_key = (body.get('api_key') if is_admin_test else None) or os.environ.get('ELEVENLABS_API_KEY', '').strip()
    voice_id = (body.get('voice_id') if is_admin_test else None) or os.environ.get('ELEVENLABS_VOICE_ID', 'cgSgspJ2msm6clMCkdW9').strip()
    model_id = (body.get('model_id') if is_admin_test else None) or os.environ.get('ELEVENLABS_MODEL_ID', 'eleven_multilingual_v2').strip()

    if not is_admin_test and (not enabled or not api_key):
        return ('', 204)
    if not api_key:
        return jsonify(ok=False, error='ELEVENLABS_API_KEY belum diisi.'), 400
    if not voice_id:
        voice_id = 'cgSgspJ2msm6clMCkdW9'
    if not model_id:
        model_id = 'eleven_multilingual_v2'

    section = str(body.get('section') or '').strip().lower()
    text = str(body.get('text') or '').strip() if is_admin_test else _TTS_SECTION_PROMPTS.get(section, '')
    if not text:
        text = _TTS_SECTION_PROMPTS.get(section) or 'Halo! Suara ElevenLabs Pixora sudah aktif dan siap digunakan!'

    cache_key = hashlib.md5(f'{voice_id}|{model_id}|0.95|{text}'.encode('utf-8')).hexdigest()
    if not is_admin_test:
        cached = _TTS_MEM_CACHE.get(cache_key)
        if cached:
            return Response(cached, mimetype='audio/mpeg', headers={'Cache-Control': 'public, max-age=86400'})
        disk_path = os.path.join(_TTS_CACHE_DIR, f'{cache_key}.mp3')
        if os.path.isfile(disk_path):
            try:
                with open(disk_path, 'rb') as f:
                    audio_bytes = f.read()
                if audio_bytes:
                    _TTS_MEM_CACHE[cache_key] = audio_bytes
                    return Response(audio_bytes, mimetype='audio/mpeg', headers={'Cache-Control': 'public, max-age=86400'})
            except Exception:
                pass

    url = f'https://api.elevenlabs.io/v1/text-to-speech/{voice_id}'
    headers = {
        'xi-api-key': api_key,
        'Accept': 'audio/mpeg',
        'Content-Type': 'application/json',
    }
    payload = {
        'text': text,
        'model_id': model_id,
        'voice_settings': {
            'stability': 0.42,
            'similarity_boost': 0.78,
            'style': 0.35,
            'speed': 0.95,
        },
    }
    try:
        resp = _get_http_session().post(url, headers=headers, json=payload, timeout=20)
        if resp.status_code != 200:
            err_msg = resp.text[:220]
            try:
                j = resp.json()
                detail = j.get('detail')
                if isinstance(detail, dict):
                    err_msg = detail.get('message') or str(detail)
                elif detail:
                    err_msg = str(detail)
            except Exception:
                pass
            return jsonify(ok=False, error=f'ElevenLabs HTTP {resp.status_code}: {err_msg}'), 502
        audio_bytes = resp.content
        if not audio_bytes:
            return jsonify(ok=False, error='Audio kosong dari ElevenLabs.'), 502
        _TTS_MEM_CACHE[cache_key] = audio_bytes
        try:
            os.makedirs(_TTS_CACHE_DIR, exist_ok=True)
            with open(os.path.join(_TTS_CACHE_DIR, f'{cache_key}.mp3'), 'wb') as f:
                f.write(audio_bytes)
        except Exception:
            pass
        return Response(audio_bytes, mimetype='audio/mpeg', headers={'Cache-Control': 'public, max-age=86400'})
    except Exception as exc:
        return jsonify(ok=False, error=f'Gagal menghubungi ElevenLabs: {exc}'), 502


def _friendly_health_error(exc):
    msg = str(exc)
    low = msg.lower()
    if 'nameresolutionerror' in low or 'getaddrinfo' in low or 'name or service not known' in low:
        return 'URL tidak aktif / sesi sudah mati'
    if 'timed out' in low or 'timeout' in low:
        return 'Server timeout (>12 detik)'
    if 'connection refused' in low or 'failed to establish' in low:
        return 'Koneksi ditolak server'
    return msg[:90]


def _match_lab_model(requested_model, active_models):
    """Match a configured model ID against Bifrost /v1/models list (tolerant of vllm/ or vllm-omni/ prefixes)."""
    req = (requested_model or '').strip().lower()
    if not req or not active_models:
        return None
    req_tail = req.split('/')[-1]
    req_no_prefix = re.sub(r'^(vllm-omni[^/]*|vllm|openai|bifrost)/', '', req)
    for m in active_models:
        ml = str(m).strip().lower()
        ml_tail = ml.split('/')[-1]
        ml_no_prefix = re.sub(r'^(vllm-omni[^/]*|vllm|openai|bifrost)/', '', ml)
        if ml == req or ml_no_prefix == req_no_prefix or (req_tail and ml_tail == req_tail):
            return str(m)
    return None


@app.post('/api/admin/check-health')
def admin_check_health():
    if not _is_authorized_admin_request():
        return jsonify(ok=False, error='Akses khusus admin.'), 403
    _load_runtime_config()
    body = request.get_json(silent=True) or {}
    target = (body.get('target') or 'colab').strip().lower()
    health_url = (body.get('health_url') or '').strip()
    api_url = (body.get('api_url') or '').strip()
    api_key = (body.get('api_key') or os.environ.get('IMAGE_API_KEY', '')).strip()
    requested_model = (body.get('model') or '').strip()

    if target in ('qwen_lab', 'bonsai_lab'):
        bif = api_url or os.environ.get('BIFROST_API_URL', 'https://bifrost.hcm-lab.id/v1/chat/completions').strip()
        if not bif:
            return jsonify(ok=False, target=target, error='URL Server Lab (Bifrost) belum diisi.'), 400
        base_url = bif.split('/v1/chat/completions', 1)[0].rstrip('/')
        models_url = f'{base_url}/v1/models'
        if not requested_model:
            requested_model = (
                os.environ.get('QWEN_BIFROST_MODEL', 'vllm/Qwen/Qwen-Image-2.1').strip()
                if target == 'qwen_lab'
                else os.environ.get('BONSAI_IMAGE_MODEL', 'vllm-omni/prism-ml/bonsai-image-ternary-4B-unpacked').strip()
            )
        label_name = 'Qwen 2.1' if target == 'qwen_lab' else 'Bonsai 4B'
        try:
            t0 = time.time()
            headers = {'x-api-key': api_key} if api_key else {}
            mr = _get_http_session().get(models_url, headers=headers, timeout=12)
            dt_ms = int((time.time() - t0) * 1000)
            if not mr.ok:
                return jsonify(
                    ok=False,
                    target=target,
                    status_code=mr.status_code,
                    latency_ms=dt_ms,
                    error=f'Server Lab HTTP {mr.status_code}',
                    url=models_url,
                )
            mjson = mr.json() if mr.content else {}
            models = [m.get('id') for m in (mjson.get('data') or []) if isinstance(m, dict) and m.get('id')]
            matched = _match_lab_model(requested_model, models)
            if matched:
                return jsonify(
                    ok=True,
                    target=target,
                    status_code=mr.status_code,
                    latency_ms=dt_ms,
                    matched_model=matched,
                    models=models,
                    url=models_url,
                )
            return jsonify(
                ok=False,
                target=target,
                status_code=mr.status_code,
                latency_ms=dt_ms,
                models=models,
                error=f'Model {label_name} tidak aktif di Server Lab',
                url=models_url,
            )
        except Exception as exc:
            return jsonify(ok=False, target=target, error=_friendly_health_error(exc), url=models_url), 502

    if not health_url and api_url:
        first_api = api_url.split(',')[0].strip()
        if '/v1/chat/completions' in first_api:
            health_url = first_api.split('/v1/chat/completions', 1)[0].rstrip('/') + '/health'
    if not health_url:
        if target == 'lab':
            bif = os.environ.get('BIFROST_API_URL', 'https://bifrost.hcm-lab.id/v1/chat/completions').strip()
            health_url = bif.split('/v1/chat/completions', 1)[0].rstrip('/') + '/health'
        else:
            health_url = os.environ.get('IMAGE_HEALTH_URL', '').strip()
    if not health_url:
        return jsonify(ok=False, error='URL Health belum diisi.'), 400
    try:
        t0 = time.time()
        headers = {'x-api-key': api_key} if api_key else {}
        resp = _get_http_session().get(health_url, headers=headers, timeout=12)
        dt_ms = int((time.time() - t0) * 1000)
        data = resp.json() if resp.content else {}
        models = []
        if resp.ok and target == 'lab':
            models_url = health_url.rsplit('/health', 1)[0].rstrip('/') + '/v1/models'
            try:
                mr = _get_http_session().get(models_url, headers=headers, timeout=8)
                if mr.ok and mr.content:
                    mjson = mr.json()
                    models = [m.get('id') for m in (mjson.get('data') or []) if isinstance(m, dict) and m.get('id')]
            except Exception:
                pass
        return jsonify(
            ok=resp.ok,
            target=target,
            status_code=resp.status_code,
            latency_ms=dt_ms,
            health=data,
            models=models,
            url=health_url,
        )
    except Exception as exc:
        return jsonify(ok=False, target=target, error=_friendly_health_error(exc), url=health_url), 502


@app.get('/styles/<path:filename>')
def style_image(filename):
    return send_from_directory(STYLE_DIR, filename)


@app.get('/frames/<path:filename>')
def frame_image(filename):
    found = _find_frame_file(filename)
    if found:
        return send_from_directory(os.path.dirname(found), os.path.basename(found))
    return send_from_directory(FRAME_DIR, filename)


@app.get('/api/sibi/model')
def sibi_model_weights():
    model_path = os.path.join(ROOT, 'models', 'sibi_landmark_weights.json')
    if not os.path.isfile(model_path):
        return jsonify(error='Model SIBI belum dilatih.'), 404
    return send_from_directory(os.path.dirname(model_path), os.path.basename(model_path))


@app.post('/api/nesamate/verify')
def nesamate_verify():
    body = request.get_json(silent=True) or {}
    token = body.get('token') or request.form.get('token') or ''
    result = _nesamate_verify_token(token)
    return jsonify(result), (200 if result.get('valid') else 401)


@app.post('/api/nesamate/complete')
def nesamate_complete():
    body = request.get_json(silent=True) or {}
    visitor_id = body.get('visitor_id')
    if visitor_id is None or visitor_id == '':
        return jsonify(ok=False, error='visitor_id kosong.'), 400
    score = body.get('score', 100)
    duration_s = body.get('duration_s', 60)
    job_id = str(body.get('job_id') or int(time.time()))
    event_id = body.get('event_id') or f'pixora-{visitor_id}-completed-{job_id[:12]}'
    ok = _nesamate_send_event(
        visitor_id=visitor_id,
        event_type='completed',
        event_id=event_id,
        score=score,
        duration_s=duration_s,
        extra_payload={'job_id': job_id},
    )
    return jsonify(ok=ok, event_id=event_id), (200 if ok else 502)


@app.post('/api/captures')
def create_capture():
    _load_runtime_config()
    images = request.files.getlist('photos')
    style_id = request.form.get('style')
    frame_rel_path = request.form.get('frame', '').strip() or None
    default_ai_model, _ = _get_ai_visibility_config()
    ai_model_key = (request.form.get('ai_model') or default_ai_model).strip().lower()
    if ai_model_key not in _VALID_AI_MODELS:
        ai_model_key = default_ai_model
    selected_value = request.form.get('selected', '')
    raw_steps = request.form.get('steps', '').strip()
    try:
        steps = max(2, min(4, int(raw_steps))) if raw_steps else 4
    except ValueError:
        steps = 4
    guest_name = ' '.join(request.form.get('guest_name', '').split())[:32]
    guest_email = request.form.get('guest_email', '').strip()[:96]
    nesamate_token = request.form.get('nesamate_token', '').strip()[:256]
    nesamate_visitor_id = request.form.get('nesamate_visitor_id', '').strip()
    nesamate_post_id = request.form.get('nesamate_post_id', '').strip()
    nesamate_ctx = None
    if nesamate_token or nesamate_visitor_id:
        try:
            vid = int(nesamate_visitor_id) if nesamate_visitor_id else None
        except ValueError:
            vid = nesamate_visitor_id or None
        try:
            pid = int(nesamate_post_id) if nesamate_post_id else None
        except ValueError:
            pid = nesamate_post_id or None
        nesamate_ctx = {
            'token': nesamate_token,
            'visitor_id': vid,
            'post_id': pid,
            'display_name': guest_name,
            'email': guest_email,
        }
    if not guest_name and guest_email and '@' in guest_email:
        guest_name = guest_email.split('@', 1)[0][:32]
    style = next((item for item in STYLES if item['id'] == style_id), None)
    if len(images) != 5 or any(not image.filename for image in images):
        return jsonify(error='Sesi harus berisi tepat 5 foto.'), 400
    if style is None:
        return jsonify(error='Pilih salah satu style yang tersedia.'), 400
    if not guest_name:
        return jsonify(error='Isi nama sebelum membuat hasil photobooth.'), 400
    try:
        selected_indices = [int(value) for value in selected_value.split(',')]
    except ValueError:
        selected_indices = []
    if len(selected_indices) != 3 or len(set(selected_indices)) != 3 or any(
            index < 0 or index >= 5 for index in selected_indices):
        return jsonify(error='Pilih tepat 3 foto untuk frame.'), 400
    job_id = uuid.uuid4().hex
    job_path = os.path.join(JOB_DIR, job_id)
    os.makedirs(job_path, exist_ok=True)
    image_paths = []
    for index, image in enumerate(images):
        extension = os.path.splitext(secure_filename(image.filename))[1].lower()
        if extension not in ALLOWED_EXTENSIONS:
            return jsonify(error='Gunakan gambar JPG, PNG, atau WebP.'), 400
        image_path = os.path.join(job_path, 'capture_{:02d}{}'.format(index + 1, extension))
        image.save(image_path)
        image_paths.append(image_path)
    style['file'] = next(name for name in os.listdir(STYLE_DIR)
                         if os.path.splitext(name)[0] == style['id'])
    with JOBS_LOCK:
        JOBS[job_id] = {
            'status': 'processing', 'style': style['name'], 'progress': 0,
            'phase': 'Menyiapkan job...', 'guest_email': guest_email,
            'ai_model': ai_model_key,
        }
    if os.environ.get('VERCEL'):
        run_job(job_id, image_paths, selected_indices, style, guest_name,
                guest_email=guest_email, ai_model_key=ai_model_key, steps=steps,
                nesamate_ctx=nesamate_ctx, frame_rel_path=frame_rel_path)
        with JOBS_LOCK:
            job = dict(JOBS.get(job_id, {}))
        if job.get('status') == 'error':
            return jsonify(error=job.get('error', 'Proses foto gagal.')), 500
        with open(os.path.join(job_path, job['gif']), 'rb') as f:
            gif_b64 = 'data:image/gif;base64,' + base64.b64encode(f.read()).decode('ascii')
        with open(os.path.join(job_path, job['frame']), 'rb') as f:
            frame_b64 = 'data:image/jpeg;base64,' + base64.b64encode(f.read()).decode('ascii')
        story_b64 = None
        story_file = os.path.join(job_path, job.get('story', 'studio-sela-story.jpg'))
        if os.path.isfile(story_file):
            with open(story_file, 'rb') as f:
                story_b64 = 'data:image/jpeg;base64,' + base64.b64encode(f.read()).decode('ascii')
        mp4_b64 = None
        mp4_file = os.path.join(job_path, job.get('mp4', 'studio-sela-musik.mp4'))
        if os.path.isfile(mp4_file) and os.path.getsize(mp4_file) <= 3 * 1024 * 1024:
            with open(mp4_file, 'rb') as f:
                mp4_b64 = 'data:video/mp4;base64,' + base64.b64encode(f.read()).decode('ascii')
        return jsonify(
            job_id=job_id,
            status='done',
            style=job.get('style', style['name']),
            ai_model=ai_model_key,
            gif_url=gif_b64,
            mp4_url=mp4_b64,
            frame_url=frame_b64,
            story_url=story_b64,
            drive_url=job.get('drive_url'),
            qr_base64=job.get('qr_base64'),
            email_sent=job.get('email_sent', False),
            email_sent_to=job.get('email_sent_to') or guest_email,
        ), 200
    threading.Thread(target=run_job,
                     args=(job_id, image_paths, selected_indices, style, guest_name, guest_email, ai_model_key, steps, nesamate_ctx, frame_rel_path),
                     daemon=True).start()
    return jsonify(job_id=job_id), 202


@app.get('/api/jobs/<job_id>')
def job_status(job_id):
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job is None:
            return jsonify(error='Sesi photobooth tidak ditemukan.'), 404
        response = dict(job)
    if response.get('status') == 'done':
        response['gif_url'] = '/results/{}/{}'.format(job_id, response['gif'])
        if 'mp4' in response:
            response['mp4_url'] = '/results/{}/{}'.format(job_id, response['mp4'])
        response['frame_url'] = '/results/{}/{}'.format(job_id, response['frame'])
        if 'story' in response:
            response['story_url'] = '/results/{}/{}'.format(job_id, response['story'])
        if 'frame_nobg' in response:
            response['frame_nobg_url'] = '/results/{}/{}'.format(job_id, response['frame_nobg'])
        if 'zip' in response:
            response['zip_url'] = '/results/{}/{}'.format(job_id, response['zip'])
        if 'drive_url' in response:
            response['drive_url'] = response['drive_url']
            response['qr_base64'] = response.get('qr_base64')
    return jsonify(response)


@app.post('/api/jobs/<job_id>/send-email')
def send_job_email(job_id):
    """Allow desktop users who skipped email at start to enter their email at the end."""
    _load_runtime_config()
    body = request.get_json(silent=True) or {}
    email = (body.get('email') or '').strip()[:96]
    if not email or '@' not in email or '.' not in email:
        return jsonify(success=False, error='Masukkan alamat email yang valid (contoh: nama@gmail.com).'), 400

    with JOBS_LOCK:
        job = dict(JOBS.get(job_id) or {})

    guest_name = job.get('guest_name') or (body.get('guest_name') or '').strip()[:32] or email.split('@', 1)[0]
    drive_url = job.get('drive_url') or (body.get('drive_url') or '').strip()
    job_path = os.path.join(JOB_DIR, job_id)
    if not os.path.isdir(job_path):
        job_path = None

    result = gdrive_uploader.send_drive_link_email(
        recipient_email=email,
        guest_name=guest_name,
        drive_url=drive_url,
        job_id=job_id,
        job_path=job_path,
    )
    if result.get('success'):
        with JOBS_LOCK:
            if job_id in JOBS:
                JOBS[job_id]['guest_email'] = email
                JOBS[job_id]['email_sent'] = True
                JOBS[job_id]['email_sent_to'] = email
                if result.get('drive_url'):
                    JOBS[job_id]['drive_url'] = result['drive_url']
                if result.get('qr_base64'):
                    JOBS[job_id]['qr_base64'] = result['qr_base64']
    return jsonify(result), (200 if result.get('success') else 502)


@app.post('/api/jobs/<job_id>/upload-drive')
def upload_drive(job_id):
    body = request.get_json(silent=True) or {}
    fallback_drive_url = (body.get('drive_url') or '').strip()
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job is None:
            if fallback_drive_url:
                return jsonify({
                    'success': True,
                    'needs_setup': False,
                    'drive_url': fallback_drive_url,
                    'qr_base64': gdrive_uploader.generate_qr_base64(fallback_drive_url),
                })
            return jsonify(error='Sesi photobooth tidak ditemukan.'), 404
        if job.get('status') != 'done':
            return jsonify(error='Hasil foto belum siap diunggah.'), 409
        guest_name = job.get('guest_name', 'Tamu')
        guest_email = job.get('guest_email', '')
        # Return cached drive url if already uploaded
        if job.get('drive_url') and job.get('qr_base64'):
            return jsonify({
                'success': True,
                'needs_setup': False,
                'drive_url': job['drive_url'],
                'qr_base64': job['qr_base64'],
                'email_sent': job.get('email_sent', False),
                'email_sent_to': job.get('email_sent_to') or guest_email,
            })

    _load_runtime_config()
    job_path = os.path.join(JOB_DIR, job_id)
    result = gdrive_uploader.upload_job_to_drive(job_id, job_path, guest_name, guest_email=guest_email)
    with JOBS_LOCK:
        if job_id in JOBS and result.get('success'):
            JOBS[job_id]['drive_url'] = result['drive_url']
            JOBS[job_id]['qr_base64'] = result['qr_base64']
    return jsonify(result), (200 if result.get('success') or result.get('needs_setup') else 502)


@app.post('/api/jobs/<job_id>/upload-ig')
def upload_ig(job_id):
    if os.environ.get('IG_UPLOAD_ENABLED', 'false').strip().lower() not in ('1', 'true', 'yes'):
        return jsonify(success=False, error='Upload Instagram sedang dinonaktifkan.'), 403
    with JOBS_LOCK:
        job = JOBS.get(job_id)
        if job is None:
            return jsonify(error='Sesi photobooth tidak ditemukan.'), 404
        if job.get('status') != 'done':
            return jsonify(error='Hasil foto belum siap diunggah.'), 409
        # Return cached IG result if already uploaded
        if job.get('ig_url') and job.get('ig_qr_base64'):
            return jsonify({
                'success': True,
                'ig_url': job['ig_url'],
                'qr_base64': job['ig_qr_base64']
            })

    job_path = os.path.join(JOB_DIR, job_id)
    frame_path = os.path.join(job_path, 'studio-sela-frame.jpg')
    result = ig_uploader.upload_story_to_ig(frame_path)
    with JOBS_LOCK:
        if job_id in JOBS and result.get('success'):
            JOBS[job_id]['ig_url'] = result['ig_url']
            JOBS[job_id]['ig_qr_base64'] = result['qr_base64']
    return jsonify(result), (200 if result.get('success') else 502)


@app.get('/results/<job_id>/<path:filename>')
def result_image(job_id, filename):
    folder = os.path.join(JOB_DIR, job_id)
    target_path = os.path.join(folder, filename)
    is_attachment = filename.lower().endswith('.zip')
    if os.path.isfile(target_path):
        return send_from_directory(os.path.dirname(target_path), os.path.basename(target_path), as_attachment=is_attachment)
    # Fallback search if filename was requested without its subfolder
    for root, _, files in os.walk(folder):
        if filename in files:
            return send_from_directory(root, filename, as_attachment=is_attachment)
    return jsonify(error='Gambar hasil tidak ditemukan.'), 404


def warmup_models():
    """Sync centralized NesaMate bootstrap config and prepare optional local models without using GPU."""
    try:
        _load_runtime_config(force=True)
        if os.environ.get('PHOTOBOOTH_ENGINE', 'qwen').strip().lower() == 'gatys_cpu':
            import torch
            import neural_style_transfer as nst
            print('[*] Preparing VGG19 for Gatys NST on CPU...')
            nst.get_or_prepare_model('vgg19', torch.device('cpu'))
        _get_rembg_session()
        print('[*] Models ready; local GPU is not used by photobooth.')
    except Exception as err:
        print(f"[*] Pre-warm notice: {err}")


# Sinkronkan konfigurasi terpusat NesaMate saat startup (non-fatal jika offline)
try:
    _load_runtime_config(force=True)
except Exception as _boot_exc:
    print(f'[NesaMate] Startup bootstrap notice: {_boot_exc}')


if __name__ == '__main__':
    os.makedirs(JOB_DIR, exist_ok=True)
    threading.Thread(target=warmup_models, daemon=True).start()
    app.run(host='127.0.0.1', port=5000, debug=False, threaded=True)
