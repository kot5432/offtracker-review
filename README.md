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
