#!/usr/bin/env python3
"""Test onepp.js against a fake op CLI and dummy data. No 1Password access, real clipboard or keystrokes."""
import json
import os
import stat
import subprocess
import sys
import tempfile
import time

TESTS = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(TESTS, '..', 'src', 'onepp.js')
FIXTURES = os.path.join(TESTS, 'fixtures')
SECRETS = ['DUMMY-PASS-1', 'DUMMY-PIN-9', 'DUMMYOTPSECRET', '123456', 'DUMMY-NOTE', 'DUMMY-CRED-A', 'DUMMY-CRED-B',
           'DUMMY-PASSPHRASE', 'DUMMY-SUDO', 'DUMMY-OPENSSH', 'DUMMY-PKCS8', 'DUMMY-OLD-PASS', 'DUMMY-SSH-NOTE',
           'DUMMYPUB', 'DUMMYFP']
NONCE = '0123ABCD-0000-4000-8000-00000000ABCD'
failures = 0


def report(name, ok, detail=''):
    global failures
    failures += 0 if ok else 1
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  -> {detail}'))


def env_for(work, **extra):
    state = os.path.join(work, 'op-state')
    os.makedirs(state, exist_ok=True)
    env = dict(os.environ, op_path=os.path.join(TESTS, 'fake-op'), FAKE_OP_FIXTURES=FIXTURES, FAKE_OP_STATE=state,
               alfred_workflow_cache=os.path.join(work, 'cache'), alfred_workflow_data=os.path.join(work, 'data'),
               restore_delay='0.05', choice_wait='0.3')
    env.update(extra)
    return env


def osa(path, args, env):
    p = subprocess.run(['/usr/bin/osascript', '-l', 'JavaScript', path] + args, env=env, capture_output=True, text=True)
    return p.stdout.strip(), p.stderr.strip()


def mode(path):
    return oct(stat.S_IMODE(os.stat(path).st_mode))


def harness_tests(work):
    """Logic tests with the clipboard, frontmost app, keystrokes and Alfred trigger replaced (tests/harness.js)."""
    harness = os.path.join(work, 'harness-run.js')
    with open(harness, 'w', encoding='utf-8') as f:
        f.write(open(SRC, encoding='utf-8').read() + '\n' + open(os.path.join(TESTS, 'harness.js'), encoding='utf-8').read())
    out, err = osa(harness, [], env_for(work))
    try:
        for r in json.loads(out):
            report(r['name'], r['ok'], r['detail'])
    except json.JSONDecodeError:
        report('harness ran', False, (out + ' ' + err)[:800])
        return
    cache, data = os.path.join(work, 'cache'), os.path.join(work, 'data')
    report('cache dir is 0700', mode(cache) == '0o700', mode(cache))
    report('items.json is 0600', mode(os.path.join(cache, 'items.json')) == '0o600', mode(os.path.join(cache, 'items.json')))
    report('recent.json is 0600', mode(os.path.join(data, 'recent.json')) == '0o600', mode(os.path.join(data, 'recent.json')))
    cache_text = open(os.path.join(cache, 'items.json'), encoding='utf-8').read()
    report('cache holds no secrets / note text', not any(s in cache_text for s in SECRETS + ['SECRET-NOTE-FIRST-LINE']), 'leak in cache')
    leftovers = [n for n in os.listdir(cache) if n.startswith('choice-')]
    report('no choice files left behind', not leftovers, leftovers)


def native_tests(work):
    """The real frontmost app check, which harness.js replaces. It only reads."""
    script = os.path.join(work, 'native-run.js')
    with open(script, 'w', encoding='utf-8') as f:
        f.write(open(SRC, encoding='utf-8').read() + '\nrun = () => JSON.stringify(frontmost());\n')
    out, err = osa(script, [], env_for(work))
    front = json.loads(out) if out.startswith('{') else {}
    report('native frontmost app', front.get('pid', 0) > 0 and front.get('name') and isinstance(front.get('bundle'), str), out[:200] + err[:400])


def cli_tests(work):
    """Real entry points through osascript (paths that do not touch the clipboard or keystrokes)."""
    env = env_for(work)
    out, _ = osa(SRC, ['search', ''], env)
    report('cli search without cache -> create item', json.loads(out)['items'][0]['title'] == 'アイテム一覧を作成', out[:200])
    out, _ = osa(SRC, ['refresh'], env)
    report('cli refresh', out == '5 件のアイテム名を取得しました', out)
    t0 = time.time()
    out, _ = osa(SRC, ['search', 'git'], env)
    elapsed = time.time() - t0
    report('cli search git', json.loads(out)['items'][0]['title'] == 'GitHub (work)', out[:200])
    print(f'     search wall time: {elapsed * 1000:.0f} ms')
    out, _ = osa(SRC, ['fields'], dict(env, pp_ref='ACC1:V1:itemlogin1'))
    report('cli fields', len(json.loads(out)['items']) == 7 and not any(s in out for s in SECRETS), out[:200])
    out, _ = osa(SRC, ['fields'], env)
    report('cli fields without ref -> error item', 'アイテムが指定されていません' in json.loads(out)['items'][0]['title'], out[:200])
    out, _ = osa(SRC, ['action', 'ACC1:V1:itemmissing'], dict(env, pp_act='copy', pp_field='password'))
    report('cli action: op error surfaces as message', out.startswith('1Password: "itemmissing" isn\'t an item'), out)
    out, _ = osa(SRC, ['refresh'], dict(env, op_path='/nonexistent/op'))
    report('cli refresh without op -> message', 'op コマンドが見つかりません' in out, out)
    out, _ = osa(SRC, ['pick', NONCE], dict(env, pp_choice='2'))
    cf = os.path.join(work, 'cache', f'choice-{NONCE}.json')
    report('cli pick writes the choice (0600)',
           out == '' and os.path.exists(cf) and mode(cf) == '0o600' and json.load(open(cf)) == {'i': 2}, out)
    out, _ = osa(SRC, ['pick', 'bad'], env)
    report('cli pick rejects a malformed nonce', '選択を受け付けられません' in out, out)
    req = json.dumps({'n': NONCE, 't': 'x', 'v': '貼り付け', 'o': [{'t': 'a', 'k': 'b', 'i': 'icon.png'}]})
    out, _ = osa(SRC, ['choices'], dict(env, pp_choose=req))
    report('cli choices renders rows', json.loads(out)['items'][0]['arg'] == NONCE, out[:200])
    out, _ = osa(SRC, ['choices'], env)
    report('cli choices without request -> error row', '選択肢がありません' in json.loads(out)['items'][0]['title'], out[:200])
    out, err = osa(SRC, ['done', '貼り付けました', 'x', 'y'], dict(env, hud_seconds='0'))
    report('cli done with hud_seconds=0 shows nothing', out == '' and not err, out + err)


def main():
    for suite in (harness_tests, native_tests, cli_tests):
        with tempfile.TemporaryDirectory(prefix='onepp-test-') as work:
            suite(work)
    print('FAILED: %d' % failures if failures else 'all passed')
    sys.exit(1 if failures else 0)


if __name__ == '__main__':
    main()
