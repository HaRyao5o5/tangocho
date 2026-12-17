// Supabase の接続先。
// Supabase のダッシュボード → Project Settings → API（または Connect ボタン）にある
// 「Project URL」と「Publishable key（anon key）」を入れてください。
//
// この2つはブラウザに配られる前提の値なので、公開リポジトリに入れても大丈夫です。
// データは「ログインした本人の行だけ読み書きできる」ルール（supabase/schema.sql）で守られています。
// ※「secret key」「service_role key」は絶対にここに入れないでください。
window.TANGO_CONFIG = {
  supabaseUrl: "https://fjmdbcyidoyaslnitbcv.supabase.co",
  supabaseKey: "sb_publishable_KiwMFNGI-UPOrvp7tjExUA_6Mj0CodF"
};
