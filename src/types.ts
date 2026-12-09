import type { SupabaseClient, Session } from '@supabase/supabase-js';
import type { BoardDocument } from '../shared/whiteboard.js';

export type Language = 'cpp' | 'python' | 'java' | 'javascript' | 'c';
export type Program = { language: Language; code: string };
export type RunResult = { output: string; error: string; status: string; exitCode: number; time: number; memory: number; truncated: boolean };
export type Solution = { id?: string; title: string; language: Language; code: string; input: string; is_public?: boolean; updated_at?: string };
export type SolutionItem = Pick<Solution, 'id' | 'title' | 'language' | 'is_public' | 'updated_at'>;
export type CodeTemplate = { id: string; title: string; description: string; language: Language; category: string; tags: string[]; code: string; is_public?: boolean; created_at: string; updated_at: string };
export type TemplateItem = Omit<CodeTemplate, 'code'>;
export type TemplatePage = { items: TemplateItem[]; total: number; page: number; pageSize: number; hasMore: boolean };
export type Generator = { type: 'array' | 'pairs' | 'custom'; minSize: number; maxSize: number; minValue: number; maxValue: number; program?: Program };
export type StressConfig = { brute: Program; optimized: Program; generator: Generator; iterations: number; seed: number; comparison: 'tokens' | 'exact'; timeLimit: number };
export type StressJob = {
  id: string; status: 'running' | 'passed' | 'mismatch' | 'error' | 'cancelled';
  completed: number; total: number; seed: number; startedAt: number; finishedAt?: number; error: string | null;
  logs: { iteration: number; matches: boolean; bruteTime: number; optimizedTime: number }[];
  counterexample: { iteration: number; input: string; brute?: RunResult; optimized?: RunResult; generator?: RunResult; role?: string } | null;
};
export type HistoryItem = { id: string; result: StressJob; created_at: string };
export type StressStep = { status: 'passed' | 'mismatch' | 'error'; log: StressJob['logs'][number] | null; counterexample: StressJob['counterexample']; error: string | null };
export type AppConfig = { supabaseUrl: string; supabasePublishableKey: string; compilerConfigured: boolean; stressMode?: 'stepped' | 'background'; languages: { id: Language; name: string; compiler: string; extension: string }[] };
export type AppContext = { client: SupabaseClient | null; session: Session | null; config: AppConfig; requireAuth: () => boolean; notify: (message: string) => void; owner: string };

export type HeatmapDay = {
  date: string;
  total: number;
  runs: number;
  codeSaves: number;
  whiteboardSaves: number;
  level: 0 | 1 | 2 | 3 | 4;
  inRange: boolean;
};

export type HeatmapData = {
  mode: 'rolling' | 'year';
  year: number | null;
  rangeStart: string;
  rangeEnd: string;
  availableYears: number[];
  summary: {
    totalActivities: number;
    totalRuns: number;
    totalCodeSaves: number;
    totalWhiteboardSaves: number;
    activeDays: number;
    currentStreak: number;
    longestStreak: number;
  };
  days: HeatmapDay[];
};

export type PublicProfile = { id: string; username: string; created_at: string };
export type PublicProfileSummary = PublicProfile & {
  stats: {
    publicSolutions: number;
    publicTemplates: number;
    publicWhiteboards: number;
    publicPosts: number;
    recentActivity: number;
  };
};
export type PublicProfilesPage = { items: PublicProfileSummary[]; total: number; page: number; pageSize: number; hasMore: boolean };
export type PublicSolutionMeta = { id: string; title: string; language: Language; is_public: boolean; created_at: string; updated_at: string };
export type PublicTemplateMeta = TemplateItem & { is_public: boolean };
export type PublicWhiteboardMeta = { id: string; title: string; is_public: boolean; created_at: string; updated_at: string };
export type ForumPostType = 'query' | 'blog';
export type ForumAuthor = { id: string; username: string };
export type ForumPostMeta = {
  id: string;
  post_type: ForumPostType;
  topic: string;
  title: string;
  excerpt?: string;
  tags: string[];
  upvote_count: number;
  comment_count: number;
  viewer_has_upvoted?: boolean;
  author?: ForumAuthor;
  created_at: string;
  updated_at: string;
};
export type ForumPostDetail = Omit<ForumPostMeta, 'excerpt'> & {
  body: string;
  author: ForumAuthor;
  viewer_has_upvoted: boolean;
};
export type ForumPostPage = { items: ForumPostMeta[]; total: number; page: number; pageSize: number; hasMore: boolean };
export type ForumComment = {
  id: string;
  post_id: string;
  parent_id: string | null;
  body: string;
  author: ForumAuthor;
  created_at: string;
  updated_at: string;
};
export type ForumPostThreadResponse = { post: ForumPostDetail; comments: ForumComment[] };
export type PublicProfileResponse = {
  profile: PublicProfile;
  heatmap: HeatmapData;
  solutions: PublicSolutionMeta[];
  templates: PublicTemplateMeta[];
  whiteboards: PublicWhiteboardMeta[];
  posts: ForumPostMeta[];
};
export type PublicSolutionDetail = PublicSolutionMeta & { code: string; input: string };
export type PublicTemplateDetail = CodeTemplate & { is_public: boolean };
export type PublicWhiteboardDetail = PublicWhiteboardMeta & { document: BoardDocument };
