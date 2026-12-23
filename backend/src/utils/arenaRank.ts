export type ArenaTierCode = 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' | 'DIAMOND';

export interface ArenaTierDefinition {
  code: ArenaTierCode;
  name: string;
  order: number;
  min_points: number;
  max_points: number | null;
  primary_color: string;
  secondary_color: string;
  badge_bg: string;
  text_color: string;
  description: string;
}

export interface ArenaRankInfo {
  points: number;
  tier: ArenaTierDefinition;
  next_tier: ArenaTierDefinition | null;
  points_to_next_tier: number;
  progress_pct: number;
}

export const ARENA_TIERS: ArenaTierDefinition[] = [
  {
    code: 'BRONZE',
    name: 'Đồng',
    order: 1,
    min_points: 0,
    max_points: 999,
    primary_color: '#B45309',
    secondary_color: '#D97706',
    badge_bg: '#FEF3C7',
    text_color: '#92400E',
    description: 'Khởi đầu hành trình chinh phục Đấu trường KIOSTUDY',
  },
  {
    code: 'SILVER',
    name: 'Bạc',
    order: 2,
    min_points: 1000,
    max_points: 2499,
    primary_color: '#64748B',
    secondary_color: '#CBD5E1',
    badge_bg: '#F1F5F9',
    text_color: '#334155',
    description: 'Bứt phá tốc độ và nắm vững kiến thức nền tảng',
  },
  {
    code: 'GOLD',
    name: 'Vàng',
    order: 3,
    min_points: 2500,
    max_points: 4999,
    primary_color: '#CA8A04',
    secondary_color: '#FACC15',
    badge_bg: '#FEF9C3',
    text_color: '#854D0E',
    description: 'Cao thủ phản xạ nhanh với chuỗi đúng liên tiếp ấn tượng',
  },
  {
    code: 'PLATINUM',
    name: 'Bạch Kim',
    order: 4,
    min_points: 5000,
    max_points: 9999,
    primary_color: '#0891B2',
    secondary_color: '#22D3EE',
    badge_bg: '#CFFAFE',
    text_color: '#155E75',
    description: 'Tinh anh học thuật nổi bật trong top đầu toàn trường',
  },
  {
    code: 'DIAMOND',
    name: 'Kim Cương',
    order: 5,
    min_points: 10000,
    max_points: null,
    primary_color: '#4F46E5',
    secondary_color: '#38BDF8',
    badge_bg: '#E0E7FF',
    text_color: '#3730A3',
    description: 'Đỉnh cao Đấu trường — bản lĩnh và tốc độ vượt trội',
  },
];

export function getArenaRankInfo(rawPoints: number): ArenaRankInfo {
  const points = Math.max(0, Math.floor(Number.isFinite(rawPoints) ? rawPoints : 0));

  let currentIndex = 0;
  for (let i = ARENA_TIERS.length - 1; i >= 0; i -= 1) {
    if (points >= ARENA_TIERS[i].min_points) {
      currentIndex = i;
      break;
    }
  }

  const tier = ARENA_TIERS[currentIndex];
  const nextTier = currentIndex < ARENA_TIERS.length - 1 ? ARENA_TIERS[currentIndex + 1] : null;

  if (!nextTier) {
    return {
      points,
      tier,
      next_tier: null,
      points_to_next_tier: 0,
      progress_pct: 100,
    };
  }

  const span = Math.max(1, nextTier.min_points - tier.min_points);
  const gainedInTier = Math.max(0, points - tier.min_points);
  const progressPct = Math.min(100, Math.max(0, Math.round((gainedInTier / span) * 100)));
  const pointsToNext = Math.max(0, nextTier.min_points - points);

  return {
    points,
    tier,
    next_tier: nextTier,
    points_to_next_tier: pointsToNext,
    progress_pct: progressPct,
  };
}
