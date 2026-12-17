#!/usr/bin/env python3
"""Build the Alfred workflow into build/1PassPaster/ and dist/1PassPaster.alfredworkflow."""
import os
import plistlib
import shutil
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(ROOT, 'src')
OUT = os.path.join(ROOT, 'build', '1PassPaster')
DIST = os.path.join(ROOT, 'dist', '1PassPaster.alfredworkflow')
FILES = ['info.plist', 'onepp.js', 'icon.png']
VERSION = '1.4.1'
URL = 'https://github.com/heat1024/alfred-1passpaster'
OSA = '/usr/bin/osascript -l JavaScript ./onepp.js'
# op alone answers in 50 ms when it is authorized, so JXA starts only when Touch ID is needed.
AUTHORIZE_SCRIPT = (
    f'"${{op_path:-op}}" whoami >/dev/null 2>&1 || {OSA} authorize >/dev/null\n'
    'printf \'%s\' "$1"')
CMD, ALT, CTRL, SHIFT, FN = 1048576, 524288, 262144, 131072, 8388608

# Fixed object UIDs, so that an update replaces the same objects.
HOTKEY = 'EFB00966-24A1-4531-B254-E235F18013CC'
OPEN = '9B27EA7B-7F2E-42FD-BA53-4ECA07CB4393'
HIDE = '82B36029-9C65-41E5-ACB6-FF6DA6D1E5D2'
AUTHORIZE = 'E2EB1F54-8D74-4772-8D2F-D6D44047C7DA'
OPENVARS = 'FB2C5DF0-B800-4672-876D-0FCC253B884C'
UPDATETRIGGER = '0D8E0EF0-B93E-41EE-9AD1-2799E69A4740'
UPDATE = '6D05C022-9DD6-42D9-9B6A-A7387658F8AD'
ITEMS = '22850361-28F8-4A0F-8D79-8F6CFFA59C62'
ARGVARS = 'FDCC40B8-6A8F-4F23-A44A-1CD1BB0DC88F'
FIELDS = 'AAC0C737-10DA-4D67-862E-17C303ED7E0B'
RUN = 'D88ED290-2FD3-4170-8C44-35A037FEE4AF'
NOTIFY = 'B260999A-4A46-4DE5-BCC2-DE99D9B9F0B3'
REFRESH = '64B6CB85-CC8E-4224-856B-253EE7B94C1B'
EXTERNAL = '27DBB8B6-9CCD-4C03-8BA2-74F4434B083E'
CHOOSEVARS = '58441444-FAE5-404D-800E-DB6112DD2DCD'
CHOOSE = 'F77CD211-9DD8-4F25-A2E9-665F11EC6F49'
PICK = '5D70D460-4B65-478C-8840-12BC1AFE4427'


def script_filter(title, subtext, running, script, alfred_filters, keyword=None):
    config = {
        'alfredfiltersresults': alfred_filters,
        'alfredfiltersresultsmatchmode': 0,
        'argumenttreatemptyqueryasnil': False,
        'argumenttrimmode': 0,
        'argumenttype': 1,
        'escaping': 0,
        'queuedelaycustom': 3,
        'queuedelayimmediatelyinitially': True,
        'queuedelaymode': 0,
        'queuemode': 1,
        'runningsubtext': running,
        'script': script,
        'scriptargtype': 1,
        'scriptfile': '',
        'subtext': subtext,
        'title': title,
        'type': 0,
        'withspace': True,
    }
    if keyword is not None:
        config['keyword'] = keyword
    return config


def run_script(command):
    return shell_script(f'printf \'%s\' "$({OSA} {command})"')


def shell_script(script, concurrently=True):
    return {'concurrently': concurrently, 'escaping': 0, 'script': script, 'scriptargtype': 1, 'scriptfile': '', 'type': 0}


def conn(dest, mod=0, close=False):
    return {'destinationuid': dest, 'modifiers': mod, 'modifiersubtext': '', 'vitoclose': close}


def textfield(variable, label, description, default, required=True, placeholder=''):
    return {'type': 'textfield', 'variable': variable, 'label': label, 'description': description,
            'config': {'default': default, 'placeholder': placeholder, 'required': required, 'trim': True}}


README = f"""1Password CLI（op）でアイテムを検索し、パスワードなどを前面のアプリに貼り付けます。

1p <検索語>  … アイテム名・ユーザー名・URL・保管庫名・タグを部分一致で検索（スペース区切りで AND）
  ↩    パスワードを貼り付け（貼り付け後、元のクリップボードに戻します）
  ⌘↩   パスワードをコピー（既定 30 秒後に消去）
  ⌥↩   パスワードをキー入力（貼り付けできない画面用）
  ⌃↩   ワンタイムパスワードを貼り付け
  fn↩  ユーザー名 ⇥ パスワードを貼り付け
  ⇧↩   フィールド一覧から選ぶ（↩ 貼り付け / ⌘↩ コピー / ⌥↩ キー入力）
  ⌘⇧↩  プライベートリンクを貼り付け（アクセス権のある人だけが開けるリンク）
Touch ID は検索を開くときに求めます（ホットキーなら検索画面の前、キーワードなら入力が 1 秒止まったとき）。op が認証済みの間は求めません。
キーワードの場合は、Touch ID の前に検索画面をいったん閉じ、認証後に入力済みの検索語で開き直します。
アイテム一覧は、検索を開くたびに裏で取り直します。
パスワード欄が 1 つに決まらないアイテム（SSH 鍵など）は、アイテムの取得後に Alfred でフィールドを選びます（60 秒以内）。
貼り付け・キー入力が終わると、貼り付け先のウィンドウがある画面の下寄りに「貼り付けました」などを 1.5 秒表示します（フォーカスは移りません）。

必要なもの: 1Password の 設定（Settings）→ Developer →「1Password CLIと連携」（Integrate with 1Password CLI）、op CLI、Alfred のアクセシビリティ許可。
パスワードなどの値はディスクに保存しません。詳しくは {URL}
"""


def info():
    return {
        'bundleid': 'com.heat1024.1passpaster',
        'category': 'Productivity',
        'createdby': 'heat1024',
        'description': '1Password（op CLI）のアイテムを検索して貼り付け',
        'disabled': False,
        'name': '1PassPaster',
        'readme': README,
        'version': VERSION,
        'webaddress': URL,
        'variablesdontexport': [],
        'objects': [
            {'uid': HOTKEY, 'type': 'alfred.workflow.trigger.hotkey', 'version': 2, 'config': {
                'action': 0, 'argument': 0, 'focusedappvariable': False, 'focusedappvariablename': '',
                'hotkey': 0, 'hotmod': 0, 'hotstring': '', 'leftcursor': False, 'modsmode': 0, 'relatedAppsMode': 0}},
            {'uid': OPEN, 'type': 'alfred.workflow.trigger.external', 'version': 1, 'config': {
                'availableviaurlhandler': False, 'triggerid': 'open'}},
            # If Touch ID takes the keyboard from an open search, Alfred keeps it even after closing, and ⌘V goes to Alfred.
            {'uid': HIDE, 'type': 'alfred.workflow.utility.hidealfred', 'version': 1, 'config': {'unstackview': False}},
            {'uid': AUTHORIZE, 'type': 'alfred.workflow.action.script', 'version': 2,
             'config': shell_script(AUTHORIZE_SCRIPT, concurrently=False)},
            {'uid': OPENVARS, 'type': 'alfred.workflow.utility.argument', 'version': 1, 'config': {
                'argument': '', 'passthroughargument': True, 'variables': {'pp_opened': '1'}}},
            {'uid': UPDATETRIGGER, 'type': 'alfred.workflow.trigger.external', 'version': 1, 'config': {
                'availableviaurlhandler': False, 'triggerid': 'update'}},
            {'uid': UPDATE, 'type': 'alfred.workflow.action.script', 'version': 2,
             'config': run_script('refresh --if-authorized')},
            {'uid': ITEMS, 'type': 'alfred.workflow.input.scriptfilter', 'version': 3, 'config': script_filter(
                '1PassPaster', '1Password のパスワードなどを前面のアプリに貼り付け', '検索中…',
                f'{OSA} search "$1"', False, keyword='{var:keyword}')},
            {'uid': ARGVARS, 'type': 'alfred.workflow.utility.argument', 'version': 1, 'config': {
                'argument': '', 'passthroughargument': False, 'variables': {'pp_ref': '{query}'}}},
            {'uid': FIELDS, 'type': 'alfred.workflow.input.scriptfilter', 'version': 3, 'config': script_filter(
                'フィールドを選択', '', 'フィールドを取得中…（Touch ID を求められることがあります）',
                f'{OSA} fields', True)},
            {'uid': RUN, 'type': 'alfred.workflow.action.script', 'version': 2, 'config': run_script('action "$1"')},
            {'uid': NOTIFY, 'type': 'alfred.workflow.output.notification', 'version': 1, 'config': {
                'lastpathcomponent': False, 'onlyshowifquerypopulated': True, 'removeextension': False,
                'text': '{query}', 'title': '1PassPaster'}},
            {'uid': REFRESH, 'type': 'alfred.workflow.action.script', 'version': 2, 'config': run_script('refresh --if-stale')},
            {'uid': EXTERNAL, 'type': 'alfred.workflow.trigger.external', 'version': 1, 'config': {
                'availableviaurlhandler': False, 'triggerid': 'choose'}},
            {'uid': CHOOSEVARS, 'type': 'alfred.workflow.utility.argument', 'version': 1, 'config': {
                'argument': '', 'passthroughargument': False, 'variables': {'pp_choose': '{query}'}}},
            {'uid': CHOOSE, 'type': 'alfred.workflow.input.scriptfilter', 'version': 3, 'config': script_filter(
                'フィールドを選択（↩ のあと）', '', '', f'{OSA} choices', True)},
            {'uid': PICK, 'type': 'alfred.workflow.action.script', 'version': 2, 'config': run_script('pick "$1"')},
        ],
        'connections': {
            HOTKEY: [conn(HIDE)],
            OPEN: [conn(HIDE)],
            HIDE: [conn(AUTHORIZE)],
            AUTHORIZE: [conn(OPENVARS), conn(UPDATE)],
            OPENVARS: [conn(ITEMS)],
            UPDATETRIGGER: [conn(UPDATE)],
            ITEMS: [conn(RUN), conn(RUN, CMD), conn(RUN, ALT), conn(RUN, CTRL), conn(RUN, FN), conn(RUN, CMD | SHIFT),
                    conn(ARGVARS, SHIFT, close=True)],
            ARGVARS: [conn(FIELDS)],
            FIELDS: [conn(RUN), conn(RUN, CMD), conn(RUN, ALT)],
            RUN: [conn(NOTIFY), conn(REFRESH)],
            EXTERNAL: [conn(CHOOSEVARS)],
            CHOOSEVARS: [conn(CHOOSE)],
            CHOOSE: [conn(PICK)],
            PICK: [conn(NOTIFY)],
        },
        'uidata': {
            HOTKEY: {'xpos': 30, 'ypos': 40},
            OPEN: {'xpos': 30, 'ypos': 170, 'note': '検索から呼ぶ（open）'},
            HIDE: {'xpos': 170, 'ypos': 70, 'note': 'Touch ID の前に閉じる'},
            AUTHORIZE: {'xpos': 250, 'ypos': 40, 'note': '未認証なら Touch ID'},
            OPENVARS: {'xpos': 400, 'ypos': 70, 'note': 'pp_opened = 1'},
            ITEMS: {'xpos': 480, 'ypos': 40, 'note': '検索'},
            UPDATETRIGGER: {'xpos': 30, 'ypos': 300, 'note': '検索から呼ぶ（update）'},
            UPDATE: {'xpos': 210, 'ypos': 300, 'note': '一覧を取り直す（通知なし）'},
            ARGVARS: {'xpos': 670, 'ypos': 285, 'note': '⇧↩: arg → pp_ref'},
            FIELDS: {'xpos': 750, 'ypos': 255},
            RUN: {'xpos': 970, 'ypos': 40, 'note': '値の取得と貼り付け'},
            NOTIFY: {'xpos': 1170, 'ypos': 40},
            REFRESH: {'xpos': 1170, 'ypos': 170, 'note': '古い一覧を取り直す（通知なし）'},
            EXTERNAL: {'xpos': 30, 'ypos': 450, 'note': 'action から呼ぶ（choose）'},
            CHOOSEVARS: {'xpos': 230, 'ypos': 480, 'note': 'arg → pp_choose'},
            CHOOSE: {'xpos': 310, 'ypos': 450},
            PICK: {'xpos': 520, 'ypos': 450, 'note': '選んだ番号を待機中の action に渡す'},
        },
        'userconfigurationconfig': [
            textfield('keyword', 'キーワード', '検索を始めるキーワード', '1p'),
            textfield('clear_seconds', 'コピーの消去（秒）', '⌘↩ でコピーした値をクリップボードから消すまでの秒数', '30'),
            textfield('restore_delay', '貼り付け後の復元（秒）',
                      '貼り付けてから元のクリップボードに戻すまでの秒数。貼り付けが間に合わないアプリでは大きくする', '0.5'),
            textfield('hud_seconds', '完了表示（秒）', '貼り付け・キー入力の後に完了を画面に表示する秒数。0 で表示しない', '1.5'),
            textfield('cache_hours', '一覧の更新間隔（時間）', '検索を開いたときに取り直せなかった一覧がこれより古ければ、貼り付け後に裏で取り直す', '12'),
            textfield('op_path', 'op のパス', '空なら /opt/homebrew/bin/op、/usr/local/bin/op の順に探す', '', required=False,
                      placeholder='/opt/homebrew/bin/op'),
        ],
    }


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    os.makedirs(os.path.dirname(DIST), exist_ok=True)
    with open(os.path.join(OUT, 'info.plist'), 'wb') as f:
        plistlib.dump(info(), f, sort_keys=True)
    for name in ('onepp.js', 'icon.png'):
        shutil.copyfile(os.path.join(SRC, name), os.path.join(OUT, name))
    if sys.platform == 'darwin':
        subprocess.run(['plutil', '-lint', '-s', os.path.join(OUT, 'info.plist')], check=True)
    with zipfile.ZipFile(DIST, 'w', zipfile.ZIP_DEFLATED) as z:
        for name in FILES:
            z.write(os.path.join(OUT, name), name)
    print(f'built {os.path.relpath(DIST, ROOT)}')


if __name__ == '__main__':
    main()
