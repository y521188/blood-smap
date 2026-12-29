"""Cross-build native Blood executables using Blood 0.0.25 LLVM IR and Zig 0.15.2."""
from pathlib import Path
import os,sys,subprocess,time,shutil,hashlib,json
HERE=Path(__file__).resolve().parent
WORK=HERE/'.work'
DIR=WORK/'native-06'
IR={
 'linux-x64':('musl-x64','x86_64-unknown-linux-musl','x86_64-linux-musl'),
 'linux-arm64':('musl-arm64','aarch64-unknown-linux-musl','aarch64-linux-musl'),
 'darwin-arm64':('macos-arm64','macos-arm64','aarch64-macos.15.0'),
 'darwin-x64':('macos-x64','macos-x64','x86_64-macos.15.0')}
def build(platform):
    folder,target,triple=IR[platform]
    directory=DIR/(folder+'.ll')
    binary=HERE/'bin'/('smap-'+platform)
    binary.parent.mkdir(exist_ok=True)
    DIR.mkdir(exist_ok=True,parents=True)
    zig=os.environ.get('ZIG','zig')
    if '--reuse' not in sys.argv or not directory.exists():
        blood=os.environ.get('BLOOD_BIN','blood')
        subprocess.run([blood,'build','smap.main','--target',target,'--emit','ir','-o',directory],
           cwd=HERE/'engine',check=True,env={**os.environ,'BLOOD_CPU':'generic'})
    files=[str(p.relative_to(DIR)) for p in sorted(directory.glob('*.ll'))]
    assert files and any('entry.ll' in k for k in files)
    flags=['-static'] if platform.startswith('linux') else ['-Wl,-dead_strip']
    print('Building',platform,len(files),'IR files',flush=True)
    subprocess.run([zig,'cc','-target',triple,'-O2','-Wno-override-module','-fno-sanitize=all','-s',*flags,
        *files,'-o',binary],cwd=DIR,check=True,env={**os.environ,'ZIG_GLOBAL_CACHE_DIR':str(DIR/'zig-cache')})
    print(binary.name,binary.stat().st_size,hashlib.sha256(binary.read_bytes()).hexdigest(),flush=True)
if __name__=='__main__':
    for k in [s for s in sys.argv[1:] if not s.startswith('--')] or list(IR):build(k)
