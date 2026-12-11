---
name: trend
description: 週次トレンド収集(scripts/trend-watch.sh)が保存した最新の結果を表示する。ユーザーが /trend と入力したとき、または「今週のトレンド」「トレンドウォッチの結果」を見たいと言ったときに使う。
user-invocable: true
---

# 週次トレンドの表示

`/var/tmp/claude/trend-watch/latest.md` を Read し、内容をそのまま表示する。要約・並べ替え・追加調査はしない。

- ファイルがない場合は、まだ収集されていない旨と、手動実行のコマンド `~/.claude/scripts/trend-watch.sh --collect` を伝える
- 収集は水曜以降の最初の起動時に自動で走る。収集の観点は同じディレクトリの `collect-prompt.md` にある
- 過去の週は `/var/tmp/claude/trend-watch/<水曜の日付>.md` にある。ユーザーが日付を指定したときだけ読む
