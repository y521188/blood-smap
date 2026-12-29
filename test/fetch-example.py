"""Fetch only the Excalidraw 0.18.1 development JS/map pairs. No build scripts run."""
from pathlib import Path, PurePosixPath
import base64, hashlib, io, tarfile, urllib.request, time, sys

URL = 'https://registry.npmjs.org/@excalidraw/excalidraw/-/excalidraw-0.18.1.tgz'
INTEGRITY = '6i5Gt7IDTOH//qa0Z315Ly5iVRhjWpu2whrlQFqkuwrkKUWgRsMk0P5qdE7bpyDpai7jeLeWYkyj1eVAfni1lw=='
dst = Path(sys.argv[1])
dst.mkdir(parents=True, exist_ok=False)
for attempt in range(3):
    try:
        with urllib.request.urlopen(URL, timeout=45) as r:
            payload = r.read()
        break
    except OSError:
        if attempt == 2:
            raise
        time.sleep(2 ** attempt)
if hashlib.sha512(payload).digest() != base64.b64decode(INTEGRITY):
    raise RuntimeError('Excalidraw archive checksum mismatch')
count = 0
with tarfile.open(fileobj=io.BytesIO(payload), mode='r:gz') as archive:
    for m in archive:
        if not m.isfile() or not m.name.startswith('package/dist/dev/') or not m.name.endswith('.js.map'):
            continue
        rel = PurePosixPath(m.name).relative_to('package/dist/dev')
        if '..' in rel.parts or '\\' in m.name or ':' in m.name:
            raise ValueError(m.name)
        for item, name in [(m, rel), (archive.getmember(m.name[:-4]), rel.with_suffix(''))]:
            if not item.isfile():
                raise ValueError(item.name)
            target = dst / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open('xb') as f:
                f.write(archive.extractfile(item).read())
        count += 1
if count != 65:
    raise RuntimeError(f'Expected 65 pairs, found {count}')
print(f'Verified and extracted {count} JS/map pairs')
