# MotoLog セットアップ手順書（Supabase + iPhone / Android PWA）

本アプリ **MotoLog** は、ビルド不要の個人用 PWA アプリです。  
以下の手順で Supabase を設定し、静的ホスティング（GitHub Pages / Vercel / Cloudflare Pages / Netlify 等）に公開すると、iPhone と Android の 2 台でリアルタイム自動同期できるようになります。

---

## 目次
1. [Supabase プロジェクトの作成](#1-supabase-プロジェクトの作成)
2. [データベース・RLS・Storage・Realtime の構築](#2-データベースrlsstoragerealtime-の構築)
3. [認証（Email + Password）とユーザー作成](#3-認証email--passwordとユーザー作成)
4. [`config.js` へのキー設定](#4-configjs-へのキー設定)
5. [アプリを公開する（HTTPS ホスティング）](#5-アプリを公開するhttps-ホスティング)
6. [iPhone / Android で「ホーム画面に追加」する](#6-iphone--android-でホーム画面に追加する)
7. [ローカルでの動作確認方法（開発・テスト用）](#7-ローカルでの動作確認方法開発テスト用)
8. [トラブルシューティング](#8-トラブルシューティング)

---

## 1. Supabase プロジェクトの作成

1. [Supabase](https://supabase.com/) にログインし、**New Project** をクリックします。
2. プロジェクト名（例：`motolog`）、データベースパスワード、リージョン（日本・台湾利用なら **Northeast Asia (Tokyo)** 等が高速です）を設定して作成します。
3. プロジェクトの起動完了後、左メニューの **Project Settings** → **API**（または **Data API / API Keys**）を開き、以下 2 つを控えます。
   - **Project URL**（例：`https://xxxxxxxxxxxx.supabase.co`）
   - **anon public** キー（または Publishable key）

---

## 2. データベース・RLS・Storage・Realtime の構築

1. Supabase ダッシュボードの左メニューから **SQL Editor** を開きます。
2. **New query** をクリックします。
3. このフォルダ内の `supabase/schema.sql` の内容をすべてコピーして貼り付け、**Run** をクリックします。
4. `Success. No rows returned` と表示されれば完了です。以下が一括で構築されます。
   - テーブル：`user_settings`、`bikes`、`fuel_logs`、`maintenance_logs`
   - RLS（Row Level Security）：ログインしたユーザー本人のデータのみ読み書き可能
   - Storage：プライベートバケット `maintenance-photos` とユーザー別アクセス制御
   - Realtime：全 4 テーブルのリアルタイム変更配信（追加・編集・削除）

---

## 3. 認証（Email + Password）とユーザー作成

個人利用で安全に運用するため、Supabase ダッシュボードから自分のアカウントを直接作成しておくのが最も確実です。

1. 左メニューの **Authentication** → **Providers** → **Email** が **Enabled** になっていることを確認します。
2. 個人専用にする場合は、**Authentication** → **Settings**（または **Sign In / Providers**）で「Allow new users to sign up」をオフにしておくと、第三者による新規登録を防げます。
3. **Authentication** → **Users** → **Add user** → **Create new user** をクリックし、ご自身のメールアドレスとパスワードを登録します（※「Auto Confirm User」にチェックを入れるとメール確認なしで即ログインできます）。
4. **URL Configuration**（Authentication → URL Configuration）の **Site URL** に、ステップ 5 で公開するアプリの URL を登録しておきます。

---

## 4. `config.js` へのキー設定

プロジェクト直下の `config.js` を開き、手順 1 で控えた値を貼り付けます。

```javascript
export const APP_CONFIG = {
  SUPABASE_URL: 'https://あなたのプロジェクトID.supabase.co',
  SUPABASE_ANON_KEY: 'あなたのanonキー',
  STORAGE_BUCKET: 'maintenance-photos',
  DEFAULT_NTD_TO_JPY_RATE: 4.70,
  OIL_CHANGE_INTERVAL_KM: 3000,
  IMAGE_MAX_DIMENSION: 1200,
  IMAGE_JPEG_QUALITY: 0.8,
};
```

> **セキュリティ補足**  
> `SUPABASE_ANON_KEY` はブラウザに配置することが前提の公開キーです。実際のデータ保護は `supabase/schema.sql` で有効化した **RLS（Row Level Security）** によって、ログインしたユーザー本人のみに厳格に制限されています。  
> ※ `service_role` キーは絶対に `config.js` に書かないでください。

---

## 5. アプリを公開する（HTTPS ホスティング）

PWA（Service Worker・ホーム画面追加・カメラ起動）をスマホで利用するには **HTTPS** が必要です。ビルド工程がないため、どの静的ホスティングでも数分で公開できます。

### 方法 A：Cloudflare Pages（おすすめ・ドラッグ＆ドロップで簡単）
1. [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → **Upload assets** を選択。
2. プロジェクト名を入力し、このフォルダの中身一式をアップロードしてデプロイします。

### 方法 B：GitHub Pages
1. GitHub でリポジトリを作成し、このフォルダ内のファイル一式を push します。
2. リポジトリの **Settings** → **Pages** → **Branch** で `main` / `/(root)` を選んで保存します。
3. 数分後に `https://<ユーザー名>.github.io/<リポジトリ名>/` で公開されます。

### 方法 C：Vercel / Netlify
- GitHub 連携または Netlify Drop でそのままデプロイできます（ビルドコマンド空欄、出力ディレクトリ `.`）。

---

## 6. iPhone / Android で「ホーム画面に追加」する

### iPhone（Safari）
1. **Safari** で公開した URL を開きます（※Chrome ではなく Safari 推奨）。
2. 画面下部の **共有ボタン**（四角に上矢印）をタップします。
3. **「ホーム画面に追加」** を選び、右上の **「追加」** をタップします。
4. ホーム画面の **MotoLog** アイコンから起動すると、アドレスバーのない全画面アプリとして動作します。
5. 作成したメールアドレスとパスワードでログインします。

### Android（Chrome）
1. **Chrome** で公開した URL を開きます。
2. 右上のメニュー（`⋮`）をタップし、**「ホーム画面に追加」** または **「アプリをインストール」** を選択します。
3. ホーム画面の **MotoLog** アイコンから起動し、iPhone と同じメールアドレス・パスワードでログインします。

> **リアルタイム同期の確認**  
> 両方のスマホでログイン後、画面右上に緑色の **「同期中」** バッジが表示されます。片方のスマホで給油やメンテナンスを追加・編集・削除すると、もう片方の画面にもリロードなしで即座に反映されます。

---

## 7. ローカルでの動作確認方法（開発・テスト用）

Node.js は不要です。Mac に標準搭載の Python を使ってローカルサーバーを起動できます。

```bash
cd /path/to/バイク管理アプリ
python3 -m http.server 8080
```

ブラウザで `http://localhost:8080` にアクセスしてください。  
`config.js` が未設定のままでも、ログイン画面から **「デモモードで試す」** を選ぶことで、サンプル車両（NTD 車両・JPY 車両）を使って全機能をローカルでテストできます。

---

## 8. トラブルシューティング

- **`permission denied for table bikes` などのデータ読み込みエラーが出る**
  - PostgreSQL の `authenticated` ロールに対するテーブル権限（`GRANT`）が不足しています。Supabase ダッシュボードの **SQL Editor** で最新の `supabase/schema.sql`（または以下の SQL）を実行してください。
    ```sql
    grant usage on schema public to authenticated;
    grant select, insert, update, delete on table
      public.user_settings, public.bikes, public.fuel_logs, public.maintenance_logs
    to authenticated;
    ```
- **新規登録の確認メールで認証できない（リンクがエラーになる／ローカルに接続できない）**
  - 以下のいずれかで解決できます。
    1. **（おすすめ・個人利用）** Supabase ダッシュボードの **Authentication → Users** を開き、該当ユーザーのメニュー（`⋯`）から **Confirm email** を実行する（または **Add user → Create new user** で「Auto Confirm User」にチェックして作成する）。
    2. **（メール確認を省略する場合）** **Authentication → Providers → Email** で **Confirm email** をオフにして保存する。
    3. **（メールリンクを使う場合）** **Authentication → URL Configuration** の **Site URL** と **Redirect URLs** に、現在アクセスしている URL（例：`http://127.0.0.1:8765/` や公開後の `https://...`）を登録してから再登録する。
- **写真がアップロードできない／表示されない**
  - Supabase ダッシュボードの **Storage** に `maintenance-photos` バケットが存在するか、`schema.sql` の `storage.objects` ポリシーが適用されているか確認してください。
- **もう片方のスマホに即時反映されない**
  - Supabase ダッシュボードの **Database** → **Replication**（または **Publications**）で、`supabase_realtime` に `bikes`, `fuel_logs`, `maintenance_logs`, `user_settings` の 4 テーブルが含まれているか確認してください。
  - スマホがスリープから復帰した直後は自動で再同期されます。
- **為替レート API の取得が失敗する**
  - オフライン時や公開 API の一時障害時は自動的に手動設定レートへフォールバックします。設定画面から `1 NTD = ○○ JPY` を直接入力して保存すればオフラインでも正確に換算されます。
- **更新後のアプリが古いまま（Service Worker キャッシュ）**
  - コードを更新して再デプロイする際は、`sw.js` 先頭の `CACHE_NAME` のバージョン番号（例：`motolog-v1` → `motolog-v2`）を上げると、スマホ側のキャッシュが自動更新されます。
