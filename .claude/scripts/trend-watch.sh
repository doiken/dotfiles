#!/bin/bash
#
# 週次トレンド収集
#
# 概要:
#   SessionStart フックから呼ばれ、直近の水曜以降でまだ収集していなければ、
#   tmux の新しいウィンドウ (trend) で claude -p に Web 調査をさせる。
#   結果は保存してデスクトップ通知を出し、新規があれば同じウィンドウで対話セッションを
#   起動して結果を表示させる (そのまま質問を続けられる)。通知のクリックで
#   そのウィンドウを開く。フック自体は何も出力しないので、起動したセッションの
#   コンテキストは使わない。保存した結果は /trend スキル (~/.claude/skills/trend) でも表示できる。
#   tmux の外で起動した場合は裏で収集し、通知のクリックで結果ファイルを開く。
#
# 保存先 (/var/tmp/claude/trend-watch。消えても同じ話題が再掲される程度で済む):
#   <直近の水曜>.md      : その週の結果
#   <直近の水曜>.md.tmp  : 収集中の印を兼ねる書きかけ
#   latest.md            : 最新の結果へのリンク
#
# 依存:
#   - terminal-notifier (brew install terminal-notifier)
#   - jq (brew install jq)
#
# 設定 (~/.claude/settings.json):
#   "SessionStart": [
#     { "matcher": "startup", "hooks": [{ "type": "command", "command": "~/.claude/scripts/trend-watch.sh" }] }
#   ]
#
# 手動実行: ~/.claude/scripts/trend-watch.sh --collect (その週の結果があれば何もしない)
#

DIR=/var/tmp/claude/trend-watch
PROMPT="${HOME}/.claude/skills/trend/collect-prompt.md"
week=$(date -v-wed +%F)
out="${DIR}/${week}.md"

mkdir -p "${DIR}"
[[ -e "${out}" ]] && exit 0

if [[ "$1" != "--collect" ]]; then
  # 異常終了で残った書きかけは 1 時間で無効にする
  find "${out}.tmp" -mmin +60 -delete 2>/dev/null
  [[ -e "${out}.tmp" ]] && exit 0
  : > "${out}.tmp"

  # フックを待たせないよう、収集は別ウィンドウ (tmux 外なら別プロセス) で実行する
  [[ -t 0 ]] || cwd=$(jq -r '.cwd // empty' 2>/dev/null)
  if [[ -n "${TMUX_PANE}" ]]; then
    sess=$(tmux display-message -p -t "${TMUX_PANE}" '#{session_id}')
    tmux new-window -d -n trend -e "PATH=${PATH}" -t "${sess}:" \
      "$(printf '%q --collect %q' "$0" "${cwd}")"
  else
    nohup "$0" --collect "${cwd}" >/dev/null 2>&1 &
  fi
  exit 0
fi

origin_cwd="$2"

# 通知クリック時に実行するコマンドを組み立てる。tmux 内なら収集ウィンドウを選択して
# 端末を前面に出し、tmux 外なら結果ファイルを開く。
#
# NOTE VS Code のターミナルタブを特定する経路は notify.sh の vscode_focus_command と同じ
#   (詳細はそちらのコメント参照)。-execute は最小 PATH の /bin/sh で実行されるため
#   絶対パスで指定する。
focus_command() {
  local cmd sess client_pid shell_pid parent ws
  if [[ -z "${TMUX_PANE}" ]]; then
    printf "%s" "/usr/bin/open '${out}'"
    return
  fi

  cmd="$(command -v tmux) select-window -t '$(tmux display-message -p -t "${TMUX_PANE}" '#{window_id}')'"
  sess=$(tmux display-message -p -t "${TMUX_PANE}" '#{session_id}')
  client_pid=$(tmux list-clients -t "${sess}" -F '#{client_pid}' 2>/dev/null | head -1)
  shell_pid=$(ps -o ppid= -p "${client_pid}" 2>/dev/null | tr -d ' ')
  parent=$(ps -o comm= -p "$(ps -o ppid= -p "${shell_pid}" 2>/dev/null | tr -d ' ')" 2>/dev/null)

  if [[ "${parent}" == *"Visual Studio Code"* ]]; then
    ws=$(jq -r --arg c "${origin_cwd}" '.workspaceFolders[]? | select($c == . or ($c | startswith(. + "/")))' \
          "${HOME}"/.claude/ide/*.lock 2>/dev/null | head -1)
    [[ -n "${ws:-${origin_cwd}}" ]] && cmd+="; /usr/bin/open -a 'Visual Studio Code' '${ws:-${origin_cwd}}'"
    cmd+="; /usr/bin/open 'vscode://jackywjs.focus-terminal/focus?pid=${shell_pid}'"
  elif [[ -n "${__CFBundleIdentifier}" ]]; then
    cmd+="; /usr/bin/open -b '${__CFBundleIdentifier}'"
  fi
  printf "%s" "${cmd}"
}

notify() {
  terminal-notifier -title "Trend Watch" -message "$1" -group trend-watch -sound Glass \
    -execute "$(focus_command)"
}

since=$(date -v-wed -v-7d +%F)
echo "トレンド収集中 (${since} 〜 $(date +%F))。数分かかります。"

# 収集用セッションのフック (通知・本スクリプト) は無効にする
known=$(cat "${DIR}"/2*.md 2>/dev/null | grep '^### ' | tail -40)
cd "${DIR}" || exit 1
if claude -p "$(cat "${PROMPT}")

## 対象期間

${since} 〜 $(date +%F)

## 既出の話題

${known:-なし}" \
    --model sonnet --tools "WebSearch,WebFetch" --permission-prompts none \
    --no-session-persistence --settings '{"disableAllHooks": true}' \
    > "${out}.tmp" 2> "${DIR}/error.log" && grep -q '^NEW=[0-9]' "${out}.tmp"; then
  count=$(grep -m1 '^NEW=' "${out}.tmp" | tr -dc '0-9')
  grep -v '^NEW=' "${out}.tmp" > "${out}"
  ln -sf "${week}.md" "${DIR}/latest.md"
  echo
  cat "${out}"
  if (( count > 0 )); then
    notify "今週 ${count} 件"
  else
    notify "今週は新規なし"
  fi
else
  cp "${out}.tmp" "${DIR}/failed.md"
  echo "収集に失敗しました。${DIR}/error.log と failed.md を参照してください。"
  notify "収集に失敗"
fi
rm -f "${out}.tmp"

# 新規があれば、結果についてそのままやり取りできるよう対話セッションに切り替える。
# なければ結果を読めるようシェルを残す。
if [[ -t 1 ]] && (( count > 0 )); then
  cd "${origin_cwd:-${DIR}}" || exit 1
  exec claude -n "trend ${week}" "${out} を Read し、内容をそのまま表示してください。以降はこの内容について質問します。"
fi
[[ -t 1 ]] && exec "${SHELL}"
