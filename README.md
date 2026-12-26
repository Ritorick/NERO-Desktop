# NERO Desktop

NERO Store Operations の Windows 向けクライアントです。FiveM のゲーム内店舗で、勤怠・販売・製造・在庫・経費などの管理を行うためのアプリです。実際の取引・決済を行うものではありません。FiveM / Rockstar Games の公式製品ではありません。

The Windows desktop client for NERO Store Operations, a management tool for fictional businesses in FiveM.

## 利用
- Windows 10/11 x64、インターネット接続、利用権限のある NERO アカウントが必要です。
- サービスの入口: https://nero.nessdrop.com/
- オプションで FiveM の起動状態とオーバーレイを利用できます。
- 公式 Windows 配布物は本リポジトリの Releases または公式サービスを確認してください。未署名のビルドは Windows の警告が表示されることがあります。署名が有効になったと誤認させる配布は行いません。
- アンインストールは Windows の「インストールされているアプリ」から NERO を選択します。

## ソースとビルド
公開対象は `desktop/` にあるクライアント、ユーザー向けインストーラー、更新処理、オーバーレイです。
サーバー実装・実店舗データ・認証情報・環境別設定・旧非公開履歴は含みません。

Windows で Node.js と npm を利用します。
```powershell
cd desktop
npm ci
npm run package:windows
```
詳細な ZIP / NSIS インストーラーの作成手順は [desktop/installer/README.md](desktop/installer/README.md) を参照してください。

## Code signing policy

Windows 用の公式配布物には、公開ソースから追跡可能なビルドを使用します。現時点ではコード署名の申請準備中で、署名済みとしての公開は行っていません。署名サービスの承認後、検証済みの署名・更新手順を記載します。
- ソース維持・リリース承認: [Ritorick](https://github.com/Ritorick)
- 変更はレビューし、署名済みの公式リリースとコミュニティの改造ビルドを明確に区別します。
- [プライバシーについて](PRIVACY.md)

## ライセンス

このリポジトリの自作 Windows クライアントコードは [MIT License](LICENSE) で公開します。Electron、Chromium、その他の依存ライブラリには各プロジェクトのライセンスが適用されます。NERO の名称・ロゴを使用して非公式ビルドを公式配布物と誤認させないでください。
