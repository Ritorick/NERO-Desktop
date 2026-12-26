# Windows インストーラー

Windows で `desktop/` の `npm ci`、`npm run package:windows` を実行して Windows x64 クライアントを作成します。出力の NERO-win32-x64 ディレクトリ一式を ZIP に収め、アーカイブ内の最上位ディレクトリを `NERO-Windows/` としてください。ZIP 名は NERO-Client.zip。

NSIS 3.13 を [公式配布ページ](https://nsis.sourceforge.io/Download/) から取得します。リポジトリルートからコマンドを実行します。

```powershell
node desktop/installer/build-installer.cjs --zip C:\release\NERO-Client.zip --out C:\release\NERO-Setup.exe --makensis C:\tools\nsis-3.13\makensis.exe --version 1.0.0 --server-url https://nero.nessdrop.com/
```

初回インストールは Windows の案内に従い、通常の更新は NERO 内の更新機能を利用します。Windows の「インストールされているアプリ」からアンインストールできます。ユーザーデータ削除の選択肢が表示される場合は、その内容を確認してください。

署名のない自己ビルド版は公式署名版ではありません。コード署名は承認されたサービスの署名フローで処理し、配布前に署名を検証します。

## 隔離テスト

次のテストの対象は合成データのみです。

```powershell
powershell -NoProfile -File desktop/installer/test-installer.ps1 -Makensis C:\tools\nsis-3.13\makensis.exe -Node node.exe -Python python.exe
node desktop/installer/test-electron-updater.cjs --zip C:\release\NERO-Client.zip --python python.exe
```

`--test-root` 付きのテスト用インストーラーは配布してはいけません。
