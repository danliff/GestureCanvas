import type { Lang } from './i18n';

export interface Blessing {
  id: string;
  zh: string;
  en: string;
  ko: string;
}

/**
 * 50+ original New Year 2027 blessings. Each has a stable ID so the
 * blessing meaning stays the same when the user switches languages.
 */
export const BLESSINGS: Blessing[] = [
  // ── Happiness ──
  { id: 'h01', zh: '愿 2027 年，你等了很久的幸福终于找到你。', en: 'May the happiness you have been waiting for finally find you in 2027.', ko: '2027년, 오랫동안 기다려온 행복이 마침내 당신을 찾아오길.' },
  { id: 'h02', zh: '愿新的一年，你每天的平凡里都藏着小小的惊喜。', en: 'May every ordinary day in the new year hold a little surprise.', ko: '새해, 평범한 하루하루 속에 작은 놀라움이 숨어있기를.' },
  { id: 'h03', zh: '愿 2027 年让你笑得更多、更真。', en: 'May 2027 bring you more laughter — and the real kind.', ko: '2027년에 더 많이, 더 진심으로 웃을 수 있기를.' },
  { id: 'h04', zh: '愿你在新年找到属于自己的节奏，从容而快乐。', en: 'May you find your own rhythm in the new year — unhurried and happy.', ko: '새해에 나만의 리듬을 찾아 여유롭고 행복하기를.' },

  // ── Love ──
  { id: 'l01', zh: '愿你爱的人也恰好爱着你。', en: 'May the one you love happen to love you back.', ko: '당신이 사랑하는 사람이 마침 당신을 사랑하고 있기를.' },
  { id: 'l02', zh: '愿 2027 年你身边的每一份温柔，都被好好珍惜。', en: 'May every tenderness around you be cherished in 2027.', ko: '2027년, 당신 곁의 모든 따뜻함이 소중히 여겨지기를.' },
  { id: 'l03', zh: '愿新年让你与重要的人更加靠近。', en: 'May the new year draw you closer to the people who matter.', ko: '새해에 소중한 사람들과 더 가까워지기를.' },
  { id: 'l04', zh: '愿你被理解、被接纳、被温柔以待。', en: 'May you be understood, accepted, and treated with gentle care.', ko: '이해받고, 받아들여지고, 따뜻하게 대해지기를.' },

  // ── Health ──
  { id: 'w01', zh: '愿你身体健康，精力充沛地迎接每一天。', en: 'May you greet every day in good health and full energy.', ko: '건강한 몸으로 매일을 힘차게 맞이하기를.' },
  { id: 'w02', zh: '愿 2027 年你吃好、睡好、心情好。', en: 'May 2027 bring you good meals, good sleep, and a good mood.', ko: '2027년에 잘 먹고, 잘 자고, 기분 좋은 날이 가득하기를.' },
  { id: 'w03', zh: '愿你和你在乎的人都平安无恙。', en: 'May you and those you care about stay safe and well.', ko: '당신과 소중한 사람들 모두 건강하고 무사하기를.' },

  // ── Good luck ──
  { id: 'k01', zh: '愿好运不期而至，恰好落在你需要的时刻。', en: 'May good luck arrive unannounced, right when you need it.', ko: '행운이 예고 없이, 딱 필요한 순간에 찾아오기를.' },
  { id: 'k02', zh: '愿你的 2027 年，每一次选择都通向更好的远方。', en: 'May every choice you make in 2027 lead somewhere better.', ko: '2027년, 당신의 모든 선택이 더 좋은 곳으로 이끌기를.' },
  { id: 'k03', zh: '愿那些你悄悄许下的愿望在新年一一实现。', en: 'May the wishes you whispered quietly come true one by one.', ko: '조용히 빌었던 소원들이 하나하나 이루어지기를.' },
  { id: 'k04', zh: '愿 2027 年凡事顺利，步步向前。', en: 'May everything go smoothly in 2027, one step forward at a time.', ko: '2027년, 모든 일이 순조롭고 한 걸음씩 앞으로 나아가기를.' },

  // ── Courage ──
  { id: 'c01', zh: '愿你有勇气重新开始，也有自由做自己。', en: 'May you have the courage to begin again and the freedom to be yourself.', ko: '다시 시작할 용기와 나답게 살 자유가 있기를.' },
  { id: 'c02', zh: '愿你不再害怕跌倒，因为你知道自己总能站起来。', en: 'May you stop fearing the fall — you always know how to stand back up.', ko: '넘어지는 것을 두려워하지 않기를 — 다시 일어설 수 있으니까.' },
  { id: 'c03', zh: '愿 2027 年你敢于尝试那些让你心跳加速的事情。', en: 'May 2027 be the year you dare to try the things that make your heart race.', ko: '2027년, 심장이 뛰는 일들에 과감히 도전하기를.' },
  { id: 'c04', zh: '愿你温柔且坚定，哪怕前路不明。', en: 'May you be gentle yet resolute, even when the road ahead is unclear.', ko: '앞길이 보이지 않더라도 부드럽고 단단하기를.' },

  // ── Personal growth ──
  { id: 'g01', zh: '愿你默默努力的一切在新年美丽绽放。', en: 'May everything you have quietly worked for bloom beautifully in the new year.', ko: '조용히 노력해온 모든 것이 새해에 아름답게 꽃피기를.' },
  { id: 'g02', zh: '愿 2027 年让你看到自己的成长，哪怕只是一点点。', en: 'May 2027 show you how much you have grown — even just a little.', ko: '2027년에 조금이라도 성장한 자신을 발견하기를.' },
  { id: 'g03', zh: '愿你比去年更懂得爱自己。', en: 'May you love yourself a little more than last year.', ko: '작년보다 조금 더 자신을 사랑하기를.' },
  { id: 'g04', zh: '愿你成为让自己骄傲的那个人。', en: 'May you become the person you are proud to be.', ko: '스스로 자랑스러운 사람이 되기를.' },

  // ── Dreams ──
  { id: 'd01', zh: '愿 2027 年带你更靠近你真正想要的生活。', en: 'May 2027 bring you closer to the life you truly want.', ko: '2027년이 진정으로 원하는 삶에 더 가까이 데려다주기를.' },
  { id: 'd02', zh: '愿你敢做大梦，也享受小确幸。', en: 'May you dare to dream big, and savour the small joys.', ko: '큰 꿈을 꾸면서도 작은 행복을 즐기기를.' },
  { id: 'd03', zh: '愿那些遥不可及的梦，在新年变得触手可及。', en: 'May the dreams that once felt far away become within reach.', ko: '아득히 멀었던 꿈들이 손에 닿을 거리가 되기를.' },

  // ── Career aspirations ──
  { id: 'a01', zh: '愿你的才华被看见，努力被回报。', en: 'May your talent be seen and your effort rewarded.', ko: '당신의 재능이 보여지고 노력이 보상받기를.' },
  { id: 'a02', zh: '愿 2027 年你做的事情既有意义又有成就感。', en: 'May the work you do in 2027 be both meaningful and fulfilling.', ko: '2027년에 하는 일이 의미 있고 보람차기를.' },
  { id: 'a03', zh: '愿你找到让你真正热爱的事，每天充满期待地醒来。', en: 'May you find what you truly love, and wake up excited every day.', ko: '진정으로 사랑하는 일을 찾아 매일 설레며 눈뜨기를.' },

  // ── Freedom ──
  { id: 'f01', zh: '愿你自由地选择，无论别人怎么看。', en: 'May you choose freely, no matter what others think.', ko: '남의 시선에 상관없이 자유롭게 선택하기를.' },
  { id: 'f02', zh: '愿你不再为过去的遗憾所困，轻装前行。', en: 'May you let go of old regrets and travel light.', ko: '지난 아쉬움에 얽매이지 않고 가볍게 나아가기를.' },
  { id: 'f03', zh: '愿 2027 年你拥有说"不"的底气和说"好"的勇气。', en: 'May 2027 give you the confidence to say no and the courage to say yes.', ko: '2027년에 "아니요"라 할 자신감과 "네"라 할 용기를 갖기를.' },

  // ── Inner peace ──
  { id: 'p01', zh: '愿你内心平静，不被焦虑裹挟。', en: 'May you find inner peace, free from the grip of anxiety.', ko: '마음이 평온하고 불안에 휩쓸리지 않기를.' },
  { id: 'p02', zh: '愿你在喧嚣中找到属于自己的安宁。', en: 'May you find your own calm amid the noise.', ko: '소란 속에서도 나만의 고요함을 찾기를.' },
  { id: 'p03', zh: '愿你与自己和解，接纳所有不完美。', en: 'May you make peace with yourself and embrace every imperfection.', ko: '자신과 화해하고 모든 불완전함을 받아들이기를.' },
  { id: 'p04', zh: '愿夜深人静时，你的心是温暖而安定的。', en: 'May your heart feel warm and steady in the quiet of night.', ko: '깊은 밤 고요 속에서 마음이 따뜻하고 안정되기를.' },

  // ── New beginnings ──
  { id: 'n01', zh: '愿每一个结束都是更好的开始。', en: 'May every ending be a better beginning.', ko: '모든 끝이 더 좋은 시작이 되기를.' },
  { id: 'n02', zh: '愿 2027 年是你全新篇章的第一页。', en: 'May 2027 be the first page of a brand new chapter.', ko: '2027년이 완전히 새로운 장의 첫 페이지가 되기를.' },
  { id: 'n03', zh: '愿你有力量翻过旧的一页，写下新的故事。', en: 'May you have the strength to turn the old page and write a new story.', ko: '지난 페이지를 넘기고 새 이야기를 쓸 힘이 있기를.' },

  // ── Self-acceptance ──
  { id: 's01', zh: '愿你接受真实的自己，不再为别人的标准而活。', en: 'May you accept who you truly are, and stop living by someone else\'s standards.', ko: '진정한 나를 받아들이고, 남의 기준에 맞추어 살지 않기를.' },
  { id: 's02', zh: '愿你看到自己的光芒，哪怕别人还没看到。', en: 'May you see your own light, even before anyone else does.', ko: '다른 사람보다 먼저 나 자신의 빛을 발견하기를.' },
  { id: 's03', zh: '愿你温柔对待自己，像对待最好的朋友一样。', en: 'May you treat yourself as kindly as you would your dearest friend.', ko: '가장 소중한 친구에게 하듯 자신을 따뜻하게 대하기를.' },
  { id: 's04', zh: '愿你不再小看自己的力量。', en: 'May you never underestimate your own strength.', ko: '자신의 힘을 절대 과소평가하지 않기를.' },

  // ── Gratitude & wonder ──
  { id: 't01', zh: '愿你保持对世界的好奇心，像孩子一样惊叹。', en: 'May you keep your curiosity about the world, and wonder like a child.', ko: '세상에 대한 호기심을 간직하고 아이처럼 경탄하기를.' },
  { id: 't02', zh: '愿你珍惜那些看似平凡的瞬间。', en: 'May you cherish the moments that seem ordinary.', ko: '평범해 보이는 순간들을 소중히 여기기를.' },
  { id: 't03', zh: '愿你在 2027 年发现更多值得感恩的事。', en: 'May you discover even more to be grateful for in 2027.', ko: '2027년에 감사할 일을 더 많이 발견하기를.' },

  // ── Connection ──
  { id: 'x01', zh: '愿你遇见对的人，在对的时间。', en: 'May you meet the right person at the right time.', ko: '알맞은 때에 알맞은 사람을 만나기를.' },
  { id: 'x02', zh: '愿每一次分别都是为了更好的重逢。', en: 'May every parting lead to a better reunion.', ko: '모든 이별이 더 좋은 재회를 위한 것이기를.' },
  { id: 'x03', zh: '愿你的善意被世界温柔回应。', en: 'May the world respond gently to your kindness.', ko: '당신의 선의에 세상이 따뜻하게 화답하기를.' },
  { id: 'x04', zh: '愿 2027 年你不再孤单。', en: 'May you never feel alone in 2027.', ko: '2027년에 외롭지 않기를.' },
];

export function pickBlessings(count: number, seed: number): Blessing[] {
  // deterministic Fisher-Yates shuffle
  const pool = [...BLESSINGS];
  let a = seed >>> 0;
  const rng = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, count);
}

export function blessingText(b: Blessing, lang: Lang): string {
  return b[lang] || b.en;
}
