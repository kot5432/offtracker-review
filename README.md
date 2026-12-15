# OffTracker — 審査用資料

OffTracker は Windows PC 上の作業の流れを可視化し、利用者自身の振り返りと次の行動を支援するアプリです。

## 公開状況

このリポジトリは審査用に準備中です。公開版に対応する保存ソースを基準とし、公開可能な範囲を確認して順次掲載します。現時点では完全なビルド可能ソースの提供を保証していません。

## 技術構成

- Tauri 2 / Rust / Windows API：前面アプリの観測と記録
- HTML / CSS / JavaScript：振り返り画面と行動の集計
- SQLite / SQLCipher / Windows DPAPI：ローカル保存と保護

行動の良し悪しを自動判定するのではなく、作業目的と行動の流れを照らし合わせるための情報を提示します。

## 公開版

- [Microsoft Store](https://apps.microsoft.com/detail/9n7vptc37px4)
- [紹介サイト](https://offtracker-landing.vercel.app/)

実際の利用者の記録、鍵、内部運用資料は掲載対象外です。

## 審査時の確認範囲と制限

- 本リポジトリは審査用の公開資料・ソースの提供を目的とし、Store配布物そのものではありません。
- 公開対象のソースは安全性、第三者素材・依存関係の権利、プライバシーを確認した範囲に限定します。
- Store公開版とのソース対応、完全なビルド手順、第三者環境での再現性は、検証結果が記録されるまで未確認として扱います。
- 実データ、暗号鍵、認証情報、非公開の運用資料は公開しません。
- ソースの閲覧可能性は、再配布・改変の許諾を意味しません。適用されるライセンスは個別に確認してください。

## 審査員向けソース案内

現在掲載しているソースは部分公開です。2026-12-15に保存ソースの対応ファイルとGit blob SHAを照合し、READMEを除く掲載ソース・テスト全16件の一致を確認しました。基準は2026-12-11のStore向け保存ソース（594924c）です。配信MSIXとの独立したバイナリ照合ではありません。

- [記録処理](desktop/src-tauri/src/tracker.rs)・[前面ウィンドウ](desktop/src-tauri/src/window.rs)・[イベントモデル](desktop/src-tauri/src/models/event.rs)
- [振り返り画面](desktop/ui/reflection.html)・[分析処理](desktop/ui/review/reflection-analysis.js)・[候補生成](desktop/ui/review/reflection-candidates.js)
- [傾向画面](desktop/ui/trends.html)・[集計処理](desktop/ui/review/trends-metrics.js)
- [振り返りテスト](desktop/ui/reflection-analysis.test.js)・[傾向テスト](desktop/ui/trends-metrics.test.js)

この部分公開リポジトリ単独でのアプリビルドやテスト実行は保証しません。今回の照合ではテストを再実行していません。実際のアプリの確認には上記Store版をご利用ください。
