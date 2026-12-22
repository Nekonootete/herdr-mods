# herdr-mods

[Herdr](https://herdr.dev)のアプリで使う自作のmodとレイアウトです。どれもHerdrに同梱されているmodやレイアウトを複製して改造しました。

## 中身

### mods/sheet-side-groups

同梱の`sheet-side`を改造した、左のスペース一覧です。

スペースをグループにまとめ、グループごとに折りたためます。グループは一覧の上にある「New group」ボタンで作り、スペースのメニューにある「Move to group」で移します。グループの見出しを上下にドラッグすると、中のスペースごと並び順を変えられます。

スペースのメニューの「Rename」で開く画面では、スペース名の左に「高」(赤)と「中」(緑)の印を付けられます。

「New space」ボタンを押すと、名前を聞いてからスペースを作ります。グループの見出しかグループの中のスペースを選んでいるときは、そのグループの中に作ります。

スペースの行には、リポジトリ名とブランチ名を出しません。出すのは、リモートとのコミット数の差を表す矢印だけです。

### mods/sheet-tabs-rename

同梱の`sheet-tabs`を改造した、上のタブ列です。タブを右クリックすると、メニューを出さずにタブ名の変更を始めます。トラックパッドの二本指タップでも同じです。

### layouts/main-notifier.json

同梱の`main`レイアウトを複製したものです。スペース一覧に`sheet-side-groups`を、タブ列に`sheet-tabs-rename`を使います。

## 入れ方

```sh
git clone https://github.com/Nekonootete/herdr-mods.git
cp -R herdr-mods/mods/* ~/.config/herdr-app/mods/
cp herdr-mods/layouts/main-notifier.json ~/.config/herdr-app/layouts/
```

Herdrは`~/.config/herdr-app`の中のファイルが変わると、すぐに読み込み直します。レイアウトの切り替えは`ctrl-shift-l`です。

modのフォルダにHerdrが書き出す`jsconfig.json`と`gpui-kit.d.ts`は、リポジトリに入れていません。

## ライセンス

HerdrはApache License 2.0で配布されています。このリポジトリのファイルはHerdr同梱のmodとレイアウトを改造したものなので、同じApache License 2.0で公開します。全文は`LICENSE`に載せました。

元にしたのは、Herdr 0.1.21の`sheet-side`と`sheet-tabs`、Herdr 0.1.20の`main`レイアウトです。
