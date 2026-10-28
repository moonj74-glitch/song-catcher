#!/usr/bin/env python3
"""Makes a release ZIP from a commit: exactly the files `git archive` gives for that commit (or for
some paths in it), written as plain ZIP entries with no Unix permissions, extra fields or folder
entries, so any unzip tool, Windows Explorer included, unpacks them without metadata trouble.
Never overwrites: an existing ZIP of that name is an error.

Usage (from the project folder): python3 tests/make-zip.py <commit> <out.zip> [path ...]
  python3 tests/make-zip.py HEAD "deliveries/Song-Catcher-app-v0.6.3.zip" song-catcher
  python3 tests/make-zip.py HEAD "deliveries/Song-Catcher-project-v0.6.3.zip"
"""
import io, subprocess, sys, tarfile, time, zipfile

if len(sys.argv) < 3:
    sys.exit(__doc__)
commit, out, paths = sys.argv[1], sys.argv[2], sys.argv[3:]
tar = subprocess.run(['git', 'archive', '--format=tar', commit, '--', *paths], check=True, capture_output=True).stdout
count = 0
with tarfile.open(fileobj=io.BytesIO(tar)) as t, zipfile.ZipFile(out, 'x', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for m in t:
        if m.isdir():
            continue  # folders are made from the file paths when unpacking
        if not m.isfile():
            sys.exit(f'{m.name} is not an ordinary file; a release ZIP holds only files')
        info = zipfile.ZipInfo(m.name, time.gmtime(max(m.mtime, 315532800))[:6])  # (ZIP dates start in 1980)
        info.create_system = 0  # MS-DOS style: no Unix permissions
        info.external_attr = 0x20  # the plain "archive" flag (left at 0, Python would add Unix permissions)
        info.compress_type = zipfile.ZIP_DEFLATED
        z.writestr(info, t.extractfile(m).read())
        count += 1
print(f'{out}: {count} files from {commit}')
