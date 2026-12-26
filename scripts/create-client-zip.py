"""Package the exact client build into the existing NERO-Windows archive layout."""
import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

src, out = (Path(arg).resolve() for arg in sys.argv[1:])
if not (src / 'NERO.exe').is_file() or not (src / 'resources' / 'app.asar').is_file():
    raise SystemExit('Not an Electron NERO Windows build')
if out.exists():
    raise SystemExit('Output already exists')
out.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(out, "x", ZIP_DEFLATED, compresslevel=6) as archive:
    for file in sorted(src.rglob("*")):
        if file.is_symlink():
            raise SystemExit('Unexpected symbolic link')
        if file.is_file():
            archive.write(file, 'NERO-Windows/' + file.relative_to(src).as_posix())
print(out.name)
