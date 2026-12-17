// 韓国語の発音（標準発音法の主な規則）をハングルで計算する
// 例: 각질 → 각찔、하얗다 → 하야타、국물 → 궁물、신라 → 실라、같이 → 가치
//
// 規則で決まる変化（連音・濃音化・鼻音化・流音化・激音化・口蓋音化・ㅎの脱落など）は計算できるが、
// 単語ごとに決まるもの（長音 ː、사잇소리、ㄴ添加、漢字語の ㄹ の後の濃音など）は計算できない。
// その可能性がある箇所は notes で知らせる。
(function (root) {
  'use strict';

  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'.split('');
  const JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ'.split('');
  const JONG = ['', ...'ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ'.split('')];

  // 二重パッチム → [残る子音, 次に移る子音]
  const SPLIT = {ㄳ: ['ㄱ', 'ㅅ'], ㄵ: ['ㄴ', 'ㅈ'], ㄶ: ['ㄴ', 'ㅎ'], ㄺ: ['ㄹ', 'ㄱ'], ㄻ: ['ㄹ', 'ㅁ'], ㄼ: ['ㄹ', 'ㅂ'],
    ㄽ: ['ㄹ', 'ㅅ'], ㄾ: ['ㄹ', 'ㅌ'], ㄿ: ['ㄹ', 'ㅍ'], ㅀ: ['ㄹ', 'ㅎ'], ㅄ: ['ㅂ', 'ㅅ']};
  // 子音の前・語末で発音される代表音
  const REP = {ㄱ: 'ㄱ', ㄲ: 'ㄱ', ㅋ: 'ㄱ', ㄳ: 'ㄱ', ㄺ: 'ㄱ', ㄴ: 'ㄴ', ㄵ: 'ㄴ', ㄶ: 'ㄴ', ㄷ: 'ㄷ', ㅅ: 'ㄷ', ㅆ: 'ㄷ',
    ㅈ: 'ㄷ', ㅊ: 'ㄷ', ㅌ: 'ㄷ', ㅎ: 'ㄷ', ㄹ: 'ㄹ', ㄼ: 'ㄹ', ㄽ: 'ㄹ', ㄾ: 'ㄹ', ㅀ: 'ㄹ', ㅁ: 'ㅁ', ㄻ: 'ㅁ',
    ㅂ: 'ㅂ', ㅍ: 'ㅂ', ㅄ: 'ㅂ', ㄿ: 'ㅂ', ㅇ: 'ㅇ'};
  const TENSE = {ㄱ: 'ㄲ', ㄷ: 'ㄸ', ㅂ: 'ㅃ', ㅅ: 'ㅆ', ㅈ: 'ㅉ'};
  const ASP = {ㄱ: 'ㅋ', ㄷ: 'ㅌ', ㅂ: 'ㅍ', ㅈ: 'ㅊ'};
  const NASAL = {ㄱ: 'ㅇ', ㄷ: 'ㄴ', ㅂ: 'ㅁ'};
  const Y_VOWELS = ['ㅣ', 'ㅑ', 'ㅕ', 'ㅛ', 'ㅠ'];

  const isSyl = ch => ch >= '가' && ch <= '힣';
  function dec(ch) {
    const c = ch.charCodeAt(0) - 0xAC00;
    return {cho: CHO[Math.floor(c / 588)], jung: JUNG[Math.floor((c % 588) / 28)], jong: JONG[c % 28], orig: ch};
  }
  function com(s) {
    return String.fromCharCode(0xAC00 + CHO.indexOf(s.cho) * 588 + JUNG.indexOf(s.jung) * 28 + JONG.indexOf(s.jong));
  }

  // 1語（ハングルの連なり）の発音を計算する
  function word(chars, notes) {
    const S = chars.map(dec);
    for (let i = 0; i < S.length; i++) {
      const a = S[i], b = S[i + 1];
      const J = a.jong;
      if (a.orig === '밟') a.special = 'ㅂ'; // 밟다 → 밥따（例外）

      if (!b) { // 語末
        if (J) a.jong = a.special || REP[J];
        break;
      }
      const C = b.cho;
      if (!J) continue;

      // ㅎ を含むパッチム
      if (J === 'ㅎ' || J === 'ㄶ' || J === 'ㅀ') {
        const keep = J === 'ㅎ' ? '' : SPLIT[J][0];
        if (ASP[C]) { a.jong = keep; b.cho = ASP[C]; }                 // 놓고→노코、많다→만타
        else if (C === 'ㅅ') { a.jong = keep; b.cho = 'ㅆ'; }          // 닿소→다쏘
        else if (C === 'ㅇ') {                                         // 좋아→조아、싫어→시러
          a.jong = '';
          if (keep) b.cho = keep;
        } else if (C === 'ㄴ') {
          if (J === 'ㅀ') { a.jong = 'ㄹ'; b.cho = 'ㄹ'; }             // 뚫는→뚤른
          else a.jong = 'ㄴ';                                          // 놓는→논는、않네→안네
        } else a.jong = keep || 'ㄷ';
        continue;
      }

      // 激音化：パッチム + ㅎ
      if (C === 'ㅎ') {
        let keep = '', last = J;
        if (SPLIT[J]) { keep = SPLIT[J][0]; last = SPLIT[J][1]; }
        const r = REP[last];
        const asp = r === 'ㄷ' ? (last === 'ㅈ' ? 'ㅊ' : 'ㅌ') : ASP[r];
        if (asp && r !== 'ㄹ' && r !== 'ㄴ' && r !== 'ㅁ' && r !== 'ㅇ') {
          a.jong = keep; b.cho = asp;                                  // 축하→추카、밝히다→발키다、앉히다→안치다
          if (b.cho === 'ㅌ' && b.jung === 'ㅣ') b.cho = 'ㅊ';          // 닫히다→다치다
        }
        continue;
      }

      // 連音：パッチム + ㅇ
      if (C === 'ㅇ') {
        if (J === 'ㅇ') continue;
        // 솜이불→솜니불 のような ㄴ添加の可能性（語末の接尾辞 이：같이・굳이・많이 は除く）
        if (Y_VOWELS.includes(b.jung) && !(b.orig === '이' && i + 1 === S.length - 1)) notes.add('nadd');
        let keep = '', move = J;
        if (SPLIT[J]) { keep = SPLIT[J][0]; move = SPLIT[J][1]; }
        if (move === 'ㅅ' && keep) move = 'ㅆ';                        // 넋이→넉씨、값을→갑쓸
        a.jong = keep; b.cho = move;
        if (b.jung === 'ㅣ' && (move === 'ㄷ' || move === 'ㅌ')) b.cho = move === 'ㄷ' ? 'ㅈ' : 'ㅊ'; // 굳이→구지、같이→가치
        continue;
      }

      // ここからは パッチム + 子音
      let r = a.special || REP[J];
      if (J === 'ㄺ' && C === 'ㄱ') r = 'ㄹ';                          // 맑게→말께
      a.jong = r;

      // 濃音化
      if (TENSE[C] && (r === 'ㄱ' || r === 'ㄷ' || r === 'ㅂ')) b.cho = TENSE[C];          // 각질→각찔、학교→학꾜
      else if (TENSE[C] && ['ㄼ', 'ㄾ', 'ㄺ'].includes(J) && C !== 'ㅂ') b.cho = TENSE[C];  // 넓다→널따、핥다→할따、맑게→말께
      else if (TENSE[C] && ['ㄵ', 'ㄻ'].includes(J)) b.cho = TENSE[C];                     // 앉다→안따、젊다→점따
      else if (r === 'ㄹ' && 'ㄷㅅㅈ'.includes(C)) notes.add('hanja');                         // 갈등→갈뜽、발전→발쩐 の可能性
      else if ((r === 'ㄴ' || r === 'ㅁ') && TENSE[C] && b.orig === '다' && i + 1 === S.length - 1) notes.add('verb'); // 신다→신따、감다→감따 の可能性

      // ㄹ の鼻音化・流音化
      if (b.cho === 'ㄹ') {
        if (r === 'ㅁ' || r === 'ㅇ') b.cho = 'ㄴ';                    // 심리→심니、종로→종노
        else if (NASAL[r]) b.cho = 'ㄴ';                               // 국립→궁닙、협력→혐녁
        else if (r === 'ㄴ') { a.jong = 'ㄹ'; notes.add('lr'); }       // 신라→실라
      } else if (b.cho === 'ㄴ' && r === 'ㄹ') b.cho = 'ㄹ';           // 칼날→칼랄
      // 鼻音化
      if ((b.cho === 'ㄴ' || b.cho === 'ㅁ') && NASAL[a.jong]) a.jong = NASAL[a.jong]; // 국물→궁물、먹는→멍는
    }

    // 母音の規則
    S.forEach((s, i) => {
      if (s.jung === 'ㅢ' && s.cho !== 'ㅇ') s.jung = 'ㅣ';                           // 희망→히망、무늬→무니
      if (s.jung === 'ㅕ' && ['ㅈ', 'ㅉ', 'ㅊ'].includes(s.cho) && i > 0) s.jung = 'ㅓ'; // 다쳐→다처
    });
    return S.map(com).join('');
  }

  const NOTE_TEXT = {
    hanja: '漢字語なら ㄹ の後ろの ㄷ・ㅅ・ㅈ は濃音になります（갈등→갈뜽、발전→발쩐）',
    verb: '動詞・形容詞なら ㄴ・ㅁ の後ろの 다 は 따 になります（신다→신따、감다→감따）',
    nadd: 'ㄴ が加わる例外（솜이불→솜니불 など）がありえます',
    lr: 'ㄴ+ㄹ は例外で ㄴㄴ になる語（의견란→의견난 など）があります'
  };

  // 文字列全体：ハングル以外（空白など）はそのまま残す
  function pron(text) {
    const notes = new Set();
    const out = String(text || '').normalize('NFC').replace(/[가-힣]+/g, m => word([...m], notes));
    return {text: out, notes: [...notes].map(k => NOTE_TEXT[k])};
  }

  root.koPron = pron;
  if (typeof module !== 'undefined') module.exports = pron;
})(typeof window !== 'undefined' ? window : globalThis);
