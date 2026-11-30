"""批量语音转写（faster-whisper）。

用法：python transcribe.py <音频或视频> <输出.json> [模型路径]
输出：{"model": "...", "duration": 秒, "language": "zh", "segments": [{"start","end","text"}]}
"""
import json
import os
import sys
import time

os.environ.setdefault('HF_HUB_DISABLE_SYMLINKS_WARNING', '1')
os.environ.setdefault('KMP_DUPLICATE_LIB_OK', 'TRUE')


def main() -> int:
    if len(sys.argv) < 3:
        print('usage: python transcribe.py <media> <out.json> [model]', file=sys.stderr)
        return 2
    media, out = sys.argv[1], sys.argv[2]
    model_dir = sys.argv[3] if len(sys.argv) > 3 else 'small'
    from faster_whisper import WhisperModel

    print(f'[asr] loading model {model_dir}', file=sys.stderr, flush=True)
    model = WhisperModel(model_dir, device='cpu', compute_type='int8', cpu_threads=4)
    started = time.time()
    print(f'[asr] transcribing {media}', file=sys.stderr, flush=True)
    segments, info = model.transcribe(
        media,
        language='zh',
        vad_filter=True,
        vad_parameters={'min_silence_duration_ms': 500},
        beam_size=5,
        condition_on_previous_text=False,
    )
    rows = []
    for seg in segments:
        text = (seg.text or '').strip()
        if not text:
            continue
        rows.append({'start': round(seg.start, 2), 'end': round(seg.end, 2), 'text': text})
        if len(rows) % 20 == 0:
            print(f'[asr] {len(rows)} segments, t={seg.end:.0f}s', file=sys.stderr, flush=True)
    payload = {
        'model': str(model_dir),
        'duration': round(float(getattr(info, 'duration', 0) or 0), 2),
        'language': getattr(info, 'language', ''),
        'segments': rows,
        'elapsedSec': round(time.time() - started, 1),
    }
    with open(out, 'w', encoding='utf-8') as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=1)
    print(f'[asr] done: {len(rows)} segments in {payload["elapsedSec"]}s -> {out}', file=sys.stderr, flush=True)
    return 0


if __name__ == '__main__':
    sys.exit(main())
