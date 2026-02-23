'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useUser } from '../lib/useUser';
import OnboardingForm from '../components/OnboardingForm';

export default function Home() {
  const { user, loading, saveProfile } = useUser();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) {
      router.replace('/dashboard');
    }
  }, [user, loading, router]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-200 border-t-brand-600 rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) {
    return (
      <OnboardingForm
        onComplete={async (profile) => {
          await saveProfile(profile);
          router.push('/dashboard');
        }}
      />
    );
  }

  return null;
}
