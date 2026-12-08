import React, { useEffect, useState } from 'react';
import { useNyrPlay } from '../context/NyrPlayContext';

interface FixedPageHeaderProps {
  children: React.ReactNode;
  className?: string;
}

export const FixedPageHeader: React.FC<FixedPageHeaderProps> = ({ children, className = '' }) => {
  const { sidebarCollapsed } = useNyrPlay();
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
      setIsScrolled(scrollTop > 12);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <header
      className={`fixed top-5 right-5 z-30 rounded-xl px-5 py-3 border transition-all duration-300 ease-out ${
        sidebarCollapsed ? 'left-[7.5rem]' : 'left-[18.5rem]'
      } ${
        isScrolled
          ? 'liquid-glass border-white/15 shadow-lg'
          : 'bg-transparent border-transparent shadow-none'
      } ${className}`}
    >
      {children}
    </header>
  );
};
