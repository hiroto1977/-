import { buildProjectsSnapshot, type ProjectsSnapshot } from '../../shared/projectGuide';
import type { FetchContext } from './types';

/**
 * プロジェクト管理 (2026-12-30) —— 複数のプロジェクトのタスク・期限・担当・お金・困りごと。
 *
 * 計算は renderer の純関数 (`data/projects.ts`)、記録は renderer の record store (`projects` / `project-tasks` /
 * `project-costs` / `project-issues`) に在る。本 fetcher が返すのはタスクのひな形だけで、利用者の記録は持たない。
 * 資格情報も通信も使わないので `LOCAL_SERVICES` に載り、`SERVICE_DATA_ORIGIN` は 'local'。
 */
export type { ProjectsSnapshot };

export async function fetchProjectsSnapshot(_ctx: FetchContext): Promise<ProjectsSnapshot> {
  return buildProjectsSnapshot();
}
