'use client';

import { useState, useEffect } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { api } from './api';

const USER_ID_KEY = 'nutriagent_user_id';

export function useUser() {
  const [userId,  setUserId]  = useState(null);
  const [user,    setUser]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState(null);

  // On mount: load or create a UUID from localStorage
  useEffect(() => {
    let id = localStorage.getItem(USER_ID_KEY);
    if (!id) {
      id = uuidv4();
      localStorage.setItem(USER_ID_KEY, id);
    }
    setUserId(id);
  }, []);

  // When userId is known, try to fetch the profile from the backend
  useEffect(() => {
    if (!userId) return;

    api.getUser(userId)
      .then(data => {
        setUser(data);
        setLoading(false);
      })
      .catch(err => {
        // 404 = new user who hasn't completed onboarding yet
        if (err.message.includes('User not found') || err.message.includes('404')) {
          setUser(null);
        } else {
          setError(err.message);
        }
        setLoading(false);
      });
  }, [userId]);

  async function saveProfile(profile) {
    if (!userId) return;
    await api.createUser({ ...profile, id: userId });
    const fresh = await api.getUser(userId);
    setUser(fresh);
  }

  async function updateProfile(updates) {
    if (!userId || !user) return;
    await api.updateUser(userId, updates);
    const fresh = await api.getUser(userId);
    setUser(fresh);
  }

  return { userId, user, loading, error, saveProfile, updateProfile };
}
