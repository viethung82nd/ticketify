import { expect } from '@playwright/test';
import { DEMO } from '../../../api/prisma/demo/config';
import type { Stage } from './stage';

/** Signs in through the login page, as a person would (the password field is masked on screen). */
export async function signInUi(stage: Stage, email: string): Promise<void> {
  const { page } = stage;
  await page.goto('/login');
  await stage.hold(600);
  await stage.type(page.getByLabel('Email'), email);
  await stage.type(page.getByLabel('Mật khẩu'), DEMO.password);
  await stage.click(page.getByRole('button', { name: 'Đăng nhập' }));
  await expect(page).not.toHaveURL(/\/login/);
}

/** Every scenario ends clean: no page error, no console error, no 5xx, no failed request. */
export function expectNoProblems(...stages: Stage[]): void {
  expect(stages.flatMap((stage) => stage.problems)).toEqual([]);
}
