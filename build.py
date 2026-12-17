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
VERSION = '1.3.2'
URL = 'https://github.com/heat1024/alfred-1passpaster'
OSA = '/usr/bin/osascript -l JavaScript ./onepp.js'
CMD, ALT, CTRL, SHIFT, FN = 1048576, 524288, 262144, 131072, 8388608

# Fixed object UIDs, so that an update replaces the same objects.
HOTKEY = 'EFB00966-24A1-4531-B254-E235F18013CC'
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
    return {'concurrently': True, 'escaping': 0, 'script': f'printf \'%s\' "$({OSA} {command})"',
            'scriptargtype': 1, 'scriptfile': '', 'type': 0}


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
  ⌘⇧↩  プライベートリンクを貼り付け（アクセス権のある人だけが開けるリンク。アイテム一覧から作るので Touch ID は不要）
パスワード欄が 1 つに決まらないアイテム（SSH 鍵など）は、Touch ID の後に Alfred でフィールドを選びます（60 秒以内）。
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
            HOTKEY: [conn(ITEMS)],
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
            ITEMS: {'xpos': 230, 'ypos': 40, 'note': '検索（op は呼ばない）'},
            ARGVARS: {'xpos': 420, 'ypos': 285, 'note': '⇧↩: arg → pp_ref'},
            FIELDS: {'xpos': 500, 'ypos': 255},
            RUN: {'xpos': 720, 'ypos': 40, 'note': '値の取得と貼り付け'},
            NOTIFY: {'xpos': 920, 'ypos': 40},
            REFRESH: {'xpos': 920, 'ypos': 170, 'note': '古い一覧を取り直す（通知なし）'},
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
            textfield('cache_hours', '一覧の更新間隔（時間）', 'これより古いアイテム一覧は、貼り付け後に認証済みなら裏で取り直す', '12'),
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
