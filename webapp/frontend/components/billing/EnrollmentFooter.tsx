'use client';

import { createContext } from 'react';

// The review owns validation and submission, even when the modal hosts its actions.
export const EnrollmentFooter = createContext<HTMLDivElement | null>(null);
