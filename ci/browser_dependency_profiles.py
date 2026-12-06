"""Keep current browser graph policy and offline cache identity checks together."""

import base64
import hashlib
import json
import os
import pathlib
import re
import subprocess
import tempfile


def current_major_imports(control_imports):
    """current_major_imports retains the historical controls and adds the application logger binding."""
    return tuple('github.com/Laisky/gin-middlewares/v8' if path == 'github.com/Laisky/gin-middlewares/v7'
                 else path for path in control_imports) + ('github.com/Laisky/go-ramjet/library/log',)


def current_major_graph(root, imports, *, require, probe_error, unique_fields):
    """current_major_graph loads the separately reviewed, exact graph for the current Go major imports."""
    path = root / 'ci' / 'cv-browser-current-major-graph.json'
    if not path.is_file():
        return None  # Historical checkouts continue using the unchanged legacy profiles.
    try:
        profile = json.loads(path.read_text(), object_pairs_hook=unique_fields)
    except (OSError, ValueError) as error:
        raise probe_error('browser_current_major_profile_invalid') from error
    require(isinstance(profile, dict) and set(profile) == {'controlImports', 'graph'} and
            profile['controlImports'] == list(imports) and isinstance(profile['graph'], list),
            'browser_current_major_profile_invalid')
    graph = profile['graph']
    for row in graph:
        require(isinstance(row, list) and len(row) == 4 and all(isinstance(v, str) for v in row) and
                bool(re.fullmatch(r'[^\s]+', row[0])) and bool(re.fullmatch(r'v[^\s]+', row[1])) and
                all(re.fullmatch(r'h1:[A-Za-z0-9+/]{43}=', value) for value in row[2:]),
                'browser_current_major_profile_invalid')
    paths = [row[0] for row in graph]
    direct_majors = {'github.com/Laisky/go-utils/v7', 'github.com/Laisky/gin-middlewares/v8'}
    require(paths == sorted(set(paths)) and direct_majors.issubset(paths), 'browser_current_major_profile_invalid')
    return tuple(map(tuple, graph))


def verify_dependency_cache(root, graph, *, require, probe_error):
    """verify_dependency_cache requires selected cached artifacts and verifies cached bytes without fetching."""
    environment = os.environ.copy()
    environment.update(GOPROXY='off', GOSUMDB='off', GOTOOLCHAIN='local', GONOPROXY='none', GOFLAGS='-mod=readonly', GOWORK='off')
    modules = [row[0] for row in graph]
    try:
        metadata = subprocess.run(['go', 'list', '-mod=readonly', '-m', '-json', *modules],
                                  cwd=root, env=environment, capture_output=True, timeout=60)
        require(metadata.returncode == 0, 'browser_dependency_cache_unavailable')
        decoder, pending, found = json.JSONDecoder(), metadata.stdout.decode(), {}
        while pending.strip():
            entry, consumed = decoder.raw_decode(pending.lstrip())
            pending = pending.lstrip()[consumed:]
            require(isinstance(entry, dict) and entry.get('Path') not in found,
                    'browser_dependency_cache_invalid')
            found[entry.get('Path')] = entry
        require(set(found) == set(modules), 'browser_dependency_cache_incomplete')
        for module, version, checksum, mod_checksum in graph:
            entry = found[module]
            require(not entry.get('Replace') and not entry.get('Error'), 'browser_dependency_cache_invalid')
            require((entry.get('Version'), entry.get('Sum'), entry.get('GoModSum')) ==
                    (version, checksum, mod_checksum), 'browser_dependency_cache_identity_differs')
            directory, modfile = pathlib.Path(entry.get('Dir', '')), pathlib.Path(entry.get('GoMod', ''))
            require(bool(entry.get('Dir')) and bool(entry.get('GoMod')) and directory.is_dir() and modfile.is_file(),
                    'browser_dependency_cache_incomplete')
            archive, ziphash = modfile.with_suffix('.zip'), modfile.with_suffix('.ziphash')
            require(archive.is_file() and ziphash.is_file(), 'browser_dependency_cache_incomplete')
            require(ziphash.read_text().strip() == checksum, 'browser_dependency_cache_identity_differs')
            # Go's module-file checksum is dirhash.Hash1 over the single name go.mod.
            line = hashlib.sha256(modfile.read_bytes()).hexdigest() + '  go.mod\n'
            actual = 'h1:' + base64.b64encode(hashlib.sha256(line.encode()).digest()).decode()
            require(actual == mod_checksum, 'browser_dependency_cache_identity_differs')
        verified = subprocess.run(['go', 'mod', 'verify'], cwd=root, env=environment,
                                  capture_output=True, timeout=120)
        require(verified.returncode == 0, 'browser_dependency_cache_verify_failed')
    except probe_error:
        raise
    except (OSError, ValueError, UnicodeError, subprocess.TimeoutExpired) as error:
        raise probe_error('browser_dependency_cache_unavailable') from error


def prepare_manifest_graph(root, *, require, probe_error):
    """Hydrate a bound manifest graph before offline verification without changing source."""
    modbytes, sumbytes = (root / 'go.mod').read_bytes(), (root / 'go.sum').read_bytes()
    environment = os.environ.copy()
    environment.update(GOPROXY='https://proxy.golang.org', GOSUMDB='sum.golang.org', GOPRIVATE='',
                       GONOPROXY='none', GONOSUMDB='none', GOAUTH='off', GOTOOLCHAIN='local',
                       GOWORK='off', GOFLAGS='-mod=readonly')
    try:
        with tempfile.TemporaryDirectory(prefix='cv-browser-module-graph-') as temporary:
            owner = pathlib.Path(temporary)
            (owner / 'go.mod').write_bytes(modbytes)
            (owner / 'go.sum').write_bytes(sumbytes)
            process = subprocess.run(['go', 'mod', 'download'], cwd=owner, env=environment,
                                     capture_output=True, timeout=300)
            require((owner / 'go.mod').read_bytes() == modbytes and (owner / 'go.sum').read_bytes() == sumbytes,
                    'browser_dependency_preparation_changed_manifest')
            require(process.returncode == 0, 'browser_dependency_graph_preparation_failed')
    except probe_error:
        raise
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise probe_error('browser_dependency_preparation_unavailable') from exc
    require((root / 'go.mod').read_bytes() == modbytes and (root / 'go.sum').read_bytes() == sumbytes,
            'browser_dependency_preparation_changed_manifest')
