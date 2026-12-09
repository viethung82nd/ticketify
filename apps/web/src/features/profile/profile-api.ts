import {
  type ChangePasswordRequest,
  type EmailOtpSent,
  emailOtpSentSchema,
  type PointsSummary,
  pointsSummarySchema,
  type Profile,
  profileSchema,
  type RequestEmailChange,
  type UpdateProfileRequest,
  type VerifyEmailChange,
} from '@ticketify/shared';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api-client';

/** UC-C02: the user's own account. */
export async function getProfile(): Promise<Profile> {
  return profileSchema.parse((await apiClient.get<unknown>('/me/profile')).data);
}

export async function updateProfile(body: UpdateProfileRequest): Promise<Profile> {
  return profileSchema.parse((await apiClient.patch<unknown>('/me', body)).data);
}

export async function changePassword(body: ChangePasswordRequest): Promise<void> {
  await apiClient.post('/me/password', body);
}

export async function requestEmailChange(body: RequestEmailChange): Promise<EmailOtpSent> {
  return emailOtpSentSchema.parse((await apiClient.post<unknown>('/me/email/otp', body)).data);
}

export async function verifyEmailChange(body: VerifyEmailChange): Promise<Profile> {
  return profileSchema.parse((await apiClient.post<unknown>('/me/email/verify', body)).data);
}

export async function getPoints(): Promise<PointsSummary> {
  return pointsSummarySchema.parse((await apiClient.get<unknown>('/me/points')).data);
}

export const profileKeys = {
  profile: ['me', 'profile'] as const,
  points: ['me', 'points'] as const,
};

export const useProfile = (enabled = true) =>
  useQuery({ queryKey: profileKeys.profile, queryFn: getProfile, enabled });
export const usePoints = () => useQuery({ queryKey: profileKeys.points, queryFn: getPoints });
