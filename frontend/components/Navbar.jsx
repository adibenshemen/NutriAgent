'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Salad, History, User, LayoutDashboard } from 'lucide-react';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Today',   icon: LayoutDashboard },
  { href: '/history',   label: 'History', icon: History },
  { href: '/profile',   label: 'Profile', icon: User }
];

export default function Navbar() {
  const pathname = usePathname();

  return (
    <nav className="fixed bottom-0 left-0 right-0 z-50 bg-white border-t border-gray-100 shadow-lg
                    sm:static sm:shadow-none sm:border-t-0 sm:border-b sm:border-gray-100">
      <div className="max-w-2xl mx-auto flex items-center justify-between px-6 py-3 sm:py-4">
        {/* Logo — hidden on mobile bottom nav, visible on sm+ */}
        <Link href="/dashboard" className="hidden sm:flex items-center gap-2 text-brand-600 font-bold text-lg">
          <Salad size={24} />
          NutriAgent
        </Link>

        {/* Nav links */}
        <div className="flex w-full sm:w-auto justify-around sm:justify-end sm:gap-6">
          {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
            const active = pathname === href;
            return (
              <Link
                key={href}
                href={href}
                className={`flex flex-col sm:flex-row items-center gap-1 sm:gap-2 px-3 py-1
                            text-xs sm:text-sm font-medium transition-colors duration-150
                            ${active
                              ? 'text-brand-600'
                              : 'text-gray-400 hover:text-gray-700'}`}
              >
                <Icon size={20} strokeWidth={active ? 2.2 : 1.8} />
                <span>{label}</span>
              </Link>
            );
          })}
        </div>
      </div>
    </nav>
  );
}
