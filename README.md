# 単語帳（tangocho）

韓国語・中国語を読んでいてわからなかった単語を登録し、**何回調べたか**を数えながら覚える単語帳です。
PC と iPhone のどちらからでも、同じアカウントでログインすれば同じデータを使えます。

- **調べる**：単語を入力 → 登録済みなら Enter で「調べた回数」+1、未登録ならその場で登録
- **一覧**：調べた回数が多い順などで並べ替え、編集・削除
- **学習**：1回10枚のフラッシュカード。覚え度が低い・しばらく学習していない・よく調べる単語ほど出やすい。外で調べ直した単語は覚え度が0に戻る

### 韓国語の読みの自動入力

韓国語の単語を入力すると、標準発音法の規則（連音・濃音化・鼻音化・流音化・激音化・口蓋音化など）で
発音を計算して「読み」に入れます（例: 각질 → 각찔、하얗다 → 하야타）。処理はブラウザ内だけで完結し、外部APIは使いません。

- 長音（ː）は単語ごとに決まるため付きません
- 사잇소리・ㄴ添加・漢字語の ㄹ の後の濃音など、規則で決められない例外がありえる単語には注意を表示し、Naver韓国語辞書（korean.dict.naver.com）へのリンクを出します
- 読みを自分で書き換えたら、自動入力で上書きしません
- テスト: `node test/ko-pron.test.js`

## しくみ

| 役割 | 使っているもの | 例えると |
| --- | --- | --- |
| コードの保管・履歴 | GitHub | レシピ帳 |
| アプリの表示 | Vercel（静的サイト。ビルドなし） | 店舗 |
| 単語データとログイン | Supabase（PostgreSQL + Auth + Realtime） | 鍵付きの倉庫 |

データはブラウザではなく Supabase に保存されます。各単語には持ち主の `user_id` が付いていて、
行レベルセキュリティ（RLS）で「ログインした本人の行だけ」読み書きできます。

## データベースの更新履歴

すでに `supabase/schema.sql` を実行済みの場合は、追加分だけ SQL Editor で実行してください（何度実行しても大丈夫です）。

- `supabase/migrations/002_study_rounds.sql`（2026-12-18）：学習の覚え度・最終学習日時

## ファイル

```
index.html            画面
style.css             見た目
app.js                動き（Supabase とのやりとり）
config.js             Supabase の URL と公開キー
supabase/schema.sql   テーブル・権限・関数（SQL Editor で1回実行）
manifest.webmanifest  ホーム画面に追加したときのアプリ情報
icons/                アイコン
```

## セットアップ

### 1. Supabase

1. https://supabase.com で新しいプロジェクトを作る（Region は Tokyo がおすすめ）
2. 左メニュー **SQL Editor** → `supabase/schema.sql` の中身を全部貼り付けて **Run**
3. **Authentication → URL Configuration** の **Site URL** に Vercel の URL（例: `https://tangocho.vercel.app`）を入れる
   （確認メールやパスワード再設定メールのリンクの戻り先になります）
4. **Project Settings → API**（または上部の **Connect**）から
   **Project URL** と **Publishable key（anon key）** をコピーして `config.js` に貼る

> `config.js` に入れるのは公開用のキーだけです。`secret` / `service_role` キーは絶対に入れないでください。

### 2. Vercel

1. https://vercel.com → **Add New → Project** → この GitHub リポジトリを **Import**
2. Framework Preset は **Other**、ビルド設定はそのままで **Deploy**

以後は GitHub に push するたびに自動で再デプロイされます。

### 3. 最初のログイン

1. アプリを開いて「アカウントを作る」→ メールアドレスとパスワードで登録
2. 届いた確認メールのリンクを開く → アプリでログイン
3. 自分のアカウントを作り終えたら、Supabase の **Authentication → Sign In / Providers** で
   **Allow new users to sign up** をオフにしておくと、他人が勝手にアカウントを作れなくなります

### iPhone

Safari で開いて **共有 → ホーム画面に追加** すると、アプリのように全画面で起動できます。

## ローカルで動かす

```bash
python3 -m http.server 8000
# http://localhost:8000 を開く
```

（Supabase の Site URL とは別に、Authentication → URL Configuration の Redirect URLs に
`http://localhost:8000` を足しておくと、ローカルでも確認メールのリンクが戻ってきます）
