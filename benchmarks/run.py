"""Reproduce the Windows, Linux and macOS process-tree measurements from the repo root."""
import base64
import hashlib
import itertools
import json
import os
from pathlib import Path
import platform
import posixpath
import shutil
import statistics
import subprocess
import tarfile
import tempfile
import time
import urllib.request
import uuid
import sys

if os.name == 'nt':
    import winreg
    import win32con
    import win32event
    import win32job
    import win32process
    MEMORY = 'commit_mib'
else:
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event
    import psutil
    MEMORY = 'rss_mib'

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
WORK = ROOT / '.work' / 'bench'
NODE = shutil.which('node')
MODULES = HERE / 'node_modules'
# URL, SHA-512, pair count, mapped bytes, Sonda newline difference, attribution SHA-256
INPUTS = {
    'bab40': (
        'https://registry.npmjs.org/babylonjs/-/babylonjs-9.40.0.tgz',
        '36yAKDF6YDdawH3mUYb9y+MGwWSR2/xnA2rAcpxm5F0vXQUpKjZoGDZkBJepp8ABqUR88UL6MyAKUZjI1i0h8w==',
        1, 9117312, 1, 'a0d92cbc8df714912fa9e9cb37435270d2e7445ebb09d94685c8a15036460d3f'),
    'draw1': (
        'https://registry.npmjs.org/@excalidraw/excalidraw/-/excalidraw-0.18.1.tgz',
        '6i5Gt7IDTOH//qa0Z315Ly5iVRhjWpu2whrlQFqkuwrkKUWgRsMk0P5qdE7bpyDpai7jeLeWYkyj1eVAfni1lw==',
        65, 5610986, 90023, 'c3b3b222d97aaa03b2542630ee6a1c89f86ef10c45b28ccb811f25a27a62ea0e')
}


def prepare(key):
    url, integrity, count, *_ = INPUTS[key]
    archive = WORK / (key + '.tgz')
    if not archive.exists():
        with urllib.request.urlopen(url, timeout=90) as response:
            data = response.read()
        if hashlib.sha512(data).digest() != base64.b64decode(integrity):
            raise ValueError('Download checksum mismatch')
        archive.write_bytes(data)
    with archive.open('rb') as f:
        assert hashlib.file_digest(f, 'sha512').digest() == base64.b64decode(integrity)
    with tarfile.open(archive) as tar:
        for item in tar:
            if key == 'bab40':
                if item.name != 'package/babylon.js.map':
                    continue
                name = 'babylon.js'
            else:
                if not item.name.startswith('package/dist/dev/') or not item.name.endswith('.js.map'):
                    continue
                name = item.name[len('package/dist/dev/'):-4]
            assert not Path(name).is_absolute() and '..' not in Path(name).parts
            assert '\\' not in name and ':' not in name
            for member, dest in [(item, name + '.map'), (tar.getmember(item.name[:-4]), name)]:
                assert member.isfile()
                target = Path(key, dest)
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(tar.extractfile(member).read())
    files = sorted(f.as_posix() for f in Path(key).rglob('*.js'))
    assert len(files) == count
    return files


def measure_windows(args):
    """Assign the suspended Node process before it can spawn the native engine."""
    job = win32job.CreateJobObject(None, str(uuid.uuid4()))
    kind = win32job.JobObjectExtendedLimitInformation
    flags = win32con.CREATE_SUSPENDED | win32con.CREATE_NO_WINDOW
    command = subprocess.list2cmdline([NODE, *args])
    start = time.perf_counter()
    process, thread, *_ = win32process.CreateProcess(
        NODE, command, None, None, False, flags, None, None, win32process.STARTUPINFO())
    try:
        win32job.AssignProcessToJobObject(job, process)
        win32process.ResumeThread(thread)
        if win32event.WaitForSingleObject(process, 180000) != win32event.WAIT_OBJECT_0:
            win32job.TerminateJobObject(job, 1)
            raise TimeoutError(command)
        ms = (time.perf_counter() - start) * 1000
        if win32process.GetExitCodeProcess(process):
            raise RuntimeError(command)
        peak = win32job.QueryInformationJobObject(job, kind)['PeakJobMemoryUsed']
        return {'ms': round(ms, 2), 'commit_mib': round(peak / 2**20, 2)}
    finally:
        if win32event.WaitForSingleObject(process, 0) == win32event.WAIT_TIMEOUT:
            win32process.TerminateProcess(process, 1)
        thread.Close()
        process.Close()
        job.Close()


def sample_tree(pid, done):
    """Sample simultaneous RSS. A child can exit between enumeration and measurement."""
    root = psutil.Process(pid)
    peak = scans = child_scans = 0
    while not done.is_set():
        try:
            rss = root.memory_info().rss
            children = root.children(recursive=True)
        except psutil.NoSuchProcess:
            break
        child_rss = 0
        for child in children:
            try:
                child_rss += child.memory_info().rss
            except psutil.NoSuchProcess:
                pass
        peak = max(peak, rss + child_rss)
        scans += 1
        child_scans += int(child_rss > 0)
        if done.wait(.005):
            break
    assert peak > 0 and scans > 0, 'No RSS readings'
    return dict(rss_mib=round(peak / 2**20, 2), samples=scans, child_samples=child_scans)


def measure_unix(args):
    # The main thread waits for process exit directly. Sampling runs alongside it.
    done = Event()
    with ThreadPoolExecutor(max_workers=1) as pool:
        start = time.perf_counter()
        with subprocess.Popen([NODE, *args], stdout=subprocess.DEVNULL) as process:
            stats = pool.submit(sample_tree, process.pid, done)
            try:
                status = process.wait()
                ms = (time.perf_counter() - start) * 1000
            finally:
                done.set()
            if status:
                raise subprocess.CalledProcessError(status, process.args)
            return dict(ms=round(ms, 2), **stats.result())


def validate(key, tool, mode, files, report):
    _, _, count, mapped, delta, digest = INPUTS[key]
    sizes = {f: Path(f).stat().st_size for f in files}
    if tool == 'sonda':
        assets = [r for r in report['resources'] if r['kind'] == 'asset']
        assert len(assets) == count and {a['name']: a['uncompressed'] for a in assets} == sizes
        assert sum(r['uncompressed'] for r in report['resources']
                   if r['kind'] == 'chunk' and r['name'] != '[unassigned]') == mapped + delta
        if mode == 'detail':
            assert len(report['sourcemaps']) == count and all(a['gzip'] > 0 for a in assets)
        return
    sources = {}
    if tool == 'source-map-explorer':
        assert len(report['results']) == count
        for asset in report['results']:
            name = asset['bundleName'].replace('\\', '/')
            assert sizes[name] == asset['totalBytes']
            path = name.removeprefix(key + '/')
            sources[path] = {}
            for label, row in asset['files'].items():
                if label in ('[no source]', '[unmapped]', '[EOLs]', '[sourceMappingURL]'):
                    continue
                label = label.replace('%3Cdefine:import.meta.env%3E', '<define:import.meta.env>')
                if not label.startswith('file:'):
                    label = posixpath.normpath(posixpath.join(posixpath.dirname(path), label))
                sources[path][label] = row['size']
    else:
        assert report['engine'] == 'blood' and not report['skipped']
        assert report['mapped'] == mapped and len(report['bundles']) == count
        for asset in report['bundles']:
            assert sizes[key + '/' + asset['name']] == asset['total']
            sources[asset['name']] = {s['path']: s['raw'] for s in asset['items']}
        if mode == 'detail':
            assert report['previews']['included'] == report['sources'] and report['gzip'] > 0
    assert hashlib.sha256(json.dumps(sources, sort_keys=True).encode()).hexdigest() == digest


def run(key, mode, files):
    output = Path.cwd() / 'report.json'
    extra = ['--deep', '--sources', '--gzip'] if mode == 'detail' else []
    commands = {
        'blood-smap': [ROOT / 'smap.cjs', key if len(files) > 1 else files[0],
                       '--require-native', '--json', output, *extra],
        'sonda': [HERE / 'sonda.mjs', output, mode, *files],
    }
    if mode == 'basic':
        commands['source-map-explorer'] = [
            MODULES / 'source-map-explorer/bin/cli.js',
            *[a for f in files for a in (f, f + '.map')], '--no-root', '--no-border-checks', '--json', output]
    # Each tool runs first, middle and last equally often in the basic case.
    orders = list(itertools.permutations(commands))
    rows = []
    for i, order in enumerate(orders * (6 // len(orders)), 1):
        for tool in order:
            output.unlink(missing_ok=True)
            stats = (measure_windows if os.name == 'nt' else measure_unix)(commands[tool])
            validate(key, tool, mode, files, json.loads(output.read_bytes()))
            rows.append(dict(round=i, tool=tool, **stats, json_bytes=output.stat().st_size))
            print(key, mode, i, tool, stats, flush=True)
    medians = {t: {k: round(statistics.median(r[k] for r in rows if r['tool'] == t), 2)
                   for k in ('ms', MEMORY)} for t in commands}
    print('Median', medians, flush=True)
    return {'median': medians, 'runs': rows}


def main():
    if not __debug__:
        raise RuntimeError('Keep Python assertions enabled for benchmark validation')
    assert not os.environ.get('SMAP_BIN')
    versions = {name: json.loads((MODULES / name / 'package.json').read_bytes())['version']
                for name in ['source-map-explorer', 'sonda']}
    assert versions == {'source-map-explorer': '2.5.3', 'sonda': '0.15.0'}
    versions['blood-smap'] = json.loads((ROOT / 'package.json').read_bytes())['version']
    if os.name == 'nt':
        with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r'HARDWARE\DESCRIPTION\System\CentralProcessor\0') as cpu:
            model = winreg.QueryValueEx(cpu, 'ProcessorNameString')[0].strip()
    elif sys.platform == 'darwin':
        model = subprocess.check_output(['sysctl', '-n', 'machdep.cpu.brand_string'], text=True).strip()
    else:
        model = next((line.split(':', 1)[1].strip() for line in Path('/proc/cpuinfo').read_text().splitlines()
                      if line.startswith('model name')), platform.machine())
    results = {'versions': versions, 'os': platform.platform(), 'cpu': model,
               'node': subprocess.check_output([NODE, '-v'], text=True).strip(), 'cases': {}}
    if os.name != 'nt':
        arch = subprocess.check_output([NODE, '-p', 'process.arch'], text=True).strip()
        assert (arch, platform.machine()) in [('x64', 'x86_64'), ('arm64', 'arm64'), ('arm64', 'aarch64')]
        target = sys.platform + '-' + arch
        assert target == os.getenv('EXPECTED_TARGET', target)
        name = 'smap-' + target
        binary = ROOT / 'bin' / name
        digest = hashlib.sha256(binary.read_bytes()).hexdigest()
        assert digest == json.loads((ROOT / 'binaries.json').read_bytes())[name]['sha256']
        assert os.access(binary, os.X_OK)
        results.update(target=target, binary_sha256=digest, psutil=psutil.__version__,
                       python=platform.python_version(), machine=platform.machine())
        if 'GITHUB_RUN_ID' in os.environ:
            results.update(commit=os.environ['GITHUB_SHA'], run=os.environ['GITHUB_RUN_ID'],
                           attempt=os.environ['GITHUB_RUN_ATTEMPT'], runner=os.environ['RUNNER_LABEL'])
        print('Host', results, flush=True)
    WORK.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=WORK) as tmp:
        os.chdir(tmp)
        try:
            samples = {key: prepare(key) for key in INPUTS}
            for mode in ['basic', 'detail']:
                for key, files in samples.items():
                    results['cases'][key + '-' + mode] = run(key, mode, files)
                    (WORK / 'results.json').write_bytes((json.dumps(results, indent=2) + '\n').encode())
        finally:
            os.chdir(ROOT)
    if 'GITHUB_STEP_SUMMARY' in os.environ:
        with open(os.environ['GITHUB_STEP_SUMMARY'], 'a', encoding='utf8') as summary:
            print(f"## {results['runner']} · {model} · Node {results['node']}\n", file=summary)
            print('Six runs per tool and case. Medians include startup, analysis and JSON output. '
                  'The RSS sampler includes child processes.\n', file=summary)
            print('| Input | Tool | Time (ms) | Peak tree RSS (MiB) |\n|---|---|---:|---:|', file=summary)
            for case, data in results['cases'].items():
                for tool, vals in data['median'].items():
                    print(f"| {case} | {tool} | {vals['ms']} | {vals[MEMORY]} |", file=summary)
        print('BENCHMARK_JSON ' + json.dumps(results, separators=(',', ':')))


if __name__ == '__main__':
    main()
