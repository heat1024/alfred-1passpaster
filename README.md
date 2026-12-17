# 1PassPaster

An [Alfred](https://www.alfredapp.com/) workflow that searches your 1Password items with the [1Password CLI](https://developer.1password.com/docs/cli/) (`op`) and pastes a password, one-time password or any other field into the frontmost app.

- Touch ID is asked for when you open the search, before you type. After that, searching, pasting and copying do not ask again while `op` stays authorized.
- Searching uses a local list of item names, which is renewed in the background each time you open the search.
- Values are fetched with `op` only when you run an action, and are never written to disk.
- The workflow's own text (results, notifications) is in Japanese.

> Unofficial tool. Not affiliated with or endorsed by AgileBits Inc. (1Password) or Running with Crayons Ltd (Alfred).

## Requirements

| Requirement | Tested with |
|---|---|
| macOS | 26.7 |
| Alfred 5 with the Powerpack | 5.7.3 |
| 1Password for Mac, with **Settings → Developer → Integrate with 1Password CLI** turned on | 8.12 |
| 1Password CLI (`brew install 1password-cli`) | 2.39.0 |
| Python 3, only to build the workflow and run the tests | |

Alfred needs Accessibility access (**System Settings → Privacy & Security → Accessibility**) to paste and type.

## Install

```sh
git clone https://github.com/heat1024/alfred-1passpaster.git
cd alfred-1passpaster
python3 build.py
open dist/1PassPaster.alfredworkflow
```

Alfred shows its import dialog. After importing:

1. Type `1p` in Alfred and approve Touch ID. The workflow saves the names of your items for searching.
2. Optionally, set a hotkey on the workflow's Hotkey object and adjust the settings under **Configure Workflow…** in Alfred Preferences.

## Usage

Type `1p` followed by one or more words. Each word is matched as a substring against the item title, username, primary URL, vault, account and tags, and all words must match. Full-width and half-width characters match each other. Titles that start with a word are listed first. With no words, the recently used items are listed.

| Key | Action |
|---|---|
| ↩ | Paste the password, then put the previous clipboard back |
| ⌘↩ | Copy the password; it is cleared from the clipboard after 30 seconds |
| ⌥↩ | Type the password as keystrokes, for screens that block pasting such as remote consoles |
| ⌃↩ | Paste the current one-time password |
| fn↩ | Paste the username, press Tab, paste the password |
| ⇧↩ | List all fields of the item, then ↩ paste, ⌘↩ copy or ⌥↩ type the selected one |
| ⌘⇧↩ | Paste the item's private link, the same link as **Copy Private Link** in 1Password. Only people who can already access the item can open it |

**Touch ID.** With the hotkey, Touch ID comes first and the search opens once you approve. With the keyword, the search is already open: when you stop typing for a second, it closes, Touch ID comes, and the search opens again with the text you typed. Keys pressed while it is closed go to the app in front. If `op` is already authorized, the search opens at once and stays open. `op` stays authorized until it has not been used for 10 minutes, for 12 hours at most, or until 1Password locks. If you cancel, the search opens with the saved list and Touch ID is asked for when you choose an item. `op` is authorized per account; with several accounts, the one of the item you used last is asked for.

**Which field is the password.** It is the field with the Password purpose. Items without such a field use their only filled concealed field. Field labels are never guessed. If this does not give exactly one filled field (an empty password, an SSH key item with both a key passphrase and a sudo password, a secure note), Alfred opens again after Touch ID with that item's fields and you choose one. Nothing is pasted if you press Esc or do not choose within 60 seconds.

**Private link.** The link is built from the item list, so pasting it never calls `op` and never asks for Touch ID. It is the same as the output of `op item get --share-link`. An item list made by a version before 1.3.0 has no sign-in addresses; until it is refreshed, the link is fetched with `op item get --share-link`.

**Completion message.** Password prompts in a terminal often show nothing while you paste or type. After a paste or keystrokes, a small message such as 「貼り付けました」 (pasted) appears near the bottom of the screen for 1.5 seconds (`hud_seconds`), with the item title and field name. With several displays it appears on the one that holds the window you pasted into. It never takes focus and clicks pass through it, so you can keep typing. Copying (⌘↩) shows a notification instead.

**Item list.** Each time you open the search, the list is renewed in the background, and items you have just added appear in the results by themselves. After an action, a list older than `cache_hours` is also renewed, for example when you cancelled Touch ID at the start. Both happen only if `op` is already authorized for all your accounts, so they never ask for Touch ID. To renew the list yourself, choose **アイテム一覧を更新** (refresh the item list), which is shown when the query is empty.

## Settings

Set these under **Configure Workflow…**.

| Variable | Default | Meaning |
|---|---|---|
| `keyword` | `1p` | Keyword that starts a search |
| `clear_seconds` | `30` | Seconds before a copied value (⌘↩) is cleared |
| `restore_delay` | `0.5` | Seconds between pasting and putting the previous clipboard back. Raise it if an app pastes the old clipboard |
| `hud_seconds` | `1.5` | Seconds the completion message stays on screen after pasting or typing. `0` turns it off |
| `cache_hours` | `12` | Age in hours after which the item list is also renewed after an action |
| `op_path` | empty | Path to `op`. When empty, `/opt/homebrew/bin/op` and then `/usr/local/bin/op` are used |

## Security

### What is written to disk

Nothing secret. The files are:

| File | Contents |
|---|---|
| `~/Library/Caches/com.runningwithcrayons.Alfred/Workflow Data/com.heat1024.1passpaster/items.json` | Account UUID and sign-in address, vault ID and name, item ID, title and category, primary URL, tags, and for Login, Server, Database, Email Account and API Credential items the subtitle 1Password shows for the item (usually the username). No passwords and no note text. Mode 0600 in a 0700 folder |
| `~/Library/Application Support/Alfred/Workflow Data/com.heat1024.1passpaster/recent.json` | IDs of the last 10 items used |
| `choice-<random>.json` in the cache folder | Only the number of the field you chose in the field list. Deleted after use |

### How secret values are handled

- They are fetched with `op item get --reveal` only when you run an action. They exist only in the memory of the `op` and `osascript` processes of that action. The `osascript` process exits right after pasting, or after at most 60 seconds while it waits for you to choose a field.
- They are never put into Alfred variables, script arguments, notifications, the completion message or the Alfred debugger. Alfred only sees item titles, field labels and IDs.
- They stay on the clipboard for about `restore_delay` seconds when pasting, and until `clear_seconds` when copying. A copied value is cleared only if nothing else has been copied since.
- Clipboard entries are marked with `org.nspasteboard.ConcealedType` and `org.nspasteboard.TransientType`, so clipboard managers that honour these markers do not record them. They are also marked current-host-only, so Universal Clipboard does not send them to your other devices.
- Before every paste or keystroke, the workflow checks the frontmost app. If it is not the app that was in front when you started, for example because the Touch ID prompt took focus, nothing is pasted or typed and a notification tells you. If this happens before a single value is pasted, the value is copied instead.
- No key is sent while you still hold ⌘, ⇧, ⌥, ⌃ or fn, because it would become another shortcut: right after ⌘⇧↩, ⌘V would arrive as ⌘⇧V. The workflow waits until you release them. If that takes more than 3 seconds, it copies the value or stops, as above.
- Values that contain line breaks are never typed.

### Limits

- Typing (⌥↩) sends synthetic key events. Software that monitors input can see them, as it can see your own typing.
- While a value is on the clipboard, other apps can read it.
- If the clearing job cannot run, for example because you log out within `clear_seconds`, a copied value stays on the clipboard.
- Software running as your macOS user can read the files above and could change the workflow's script. Treat the workflow folder like any other code that can reach your vault.

## How it works

| Alfred object | Command | Role |
|---|---|---|
| Hotkey or External Trigger `open`, then Hide Alfred and Run Script | `op whoami`, `onepp.js authorize` | Closes an open search, asks for Touch ID if `op` is not authorized, then opens the search |
| Script Filter with the keyword | `onepp.js search` | Searches the item list. When opened with the keyword, it checks in a pause in typing whether `op` is authorized and calls the trigger `open` or `update` once |
| Run Script after opening, or External Trigger `update` | `onepp.js refresh --if-authorized` | Renews the item list |
| Run Script | `onepp.js action` | Fetches the item, picks the field, then pastes, copies or types |
| Run Script after the action | `onepp.js refresh --if-stale` | Renews an old item list |
| Script Filter after ⇧↩ | `onepp.js fields` | Lists the item's fields (labels only) |
| External Trigger `choose` and Script Filter | `onepp.js choices` | Shows the fields when the password is not clear |
| Run Script | `onepp.js pick` | Passes the chosen field number to the waiting action |

`onepp.js` is JavaScript for Automation (JXA). It needs nothing besides `op`.

Alfred has to start everything that calls `op` in the background. `op` does not extend its authorization to a process that outlives the script that started it.

## Development

```sh
python3 tests/run_tests.py   # logic tests with a fake op and dummy data
python3 build.py             # writes build/1PassPaster/ and dist/1PassPaster.alfredworkflow
```

The tests replace the clipboard, the frontmost app check, keystrokes and the Alfred trigger, so they never touch 1Password, your clipboard or other apps.

## Troubleshooting

| Symptom | What to do |
|---|---|
| Nothing happens and no notification appears | Errors are shown as notifications. Allow notifications for Alfred in **System Settings → Notifications** |
| 「op コマンドが見つかりません」 (op not found) | Install the CLI or set `op_path` |
| The previous clipboard gets pasted | Raise `restore_delay` |
| 「…に戻れなかったため、…をコピーしました」 (could not return to the app, copied instead) | Focus moved during Touch ID. Paste with ⌘V yourself |
| 「⌘ や ⇧ などのキーが押されたままのため、…をコピーしました」 (a key was still held, copied instead) | Release the keys after ↩. Paste with ⌘V yourself |

## Uninstall

Delete the workflow in Alfred Preferences. Then delete the `com.heat1024.1passpaster` folders under `~/Library/Caches/com.runningwithcrayons.Alfred/Workflow Data/` and `~/Library/Application Support/Alfred/Workflow Data/`.

## License

[MIT](LICENSE)
