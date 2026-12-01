import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { Auth } from '../components/Auth';

const authActions = vi.hoisted(() => ({
  login: vi.fn(),
  signup: vi.fn(),
}));

vi.mock('@/contexts/UserContext', () => ({
  useUser: () => authActions,
}));

describe('Auth Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Rendering', () => {
    it('renders the sign-in form by default', () => {
      render(<Auth />);

      expect(screen.getByLabelText('Email')).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });

    it('switches to the current sign-up form', () => {
      render(<Auth />);

      fireEvent.click(screen.getByRole('button', { name: /need an account\? sign up/i }));

      expect(screen.getByRole('button', { name: 'Sign Up' })).toBeInTheDocument();
      expect(screen.getByLabelText('Email')).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
      expect(screen.queryByLabelText(/confirm password/i)).not.toBeInTheDocument();
    });

    it('switches back to sign-in mode', () => {
      render(<Auth />);

      fireEvent.click(screen.getByRole('button', { name: /need an account\? sign up/i }));
      fireEvent.click(screen.getByRole('button', { name: /already have an account\? sign in/i }));

      expect(screen.getByRole('button', { name: 'Sign In' })).toBeInTheDocument();
    });
  });

  describe('Form fields', () => {
    it('uses an email input for the email field', () => {
      render(<Auth />);

      expect(screen.getByLabelText('Email')).toHaveAttribute('type', 'email');
    });

    it('uses a password input for the password field', () => {
      render(<Auth />);

      expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    });

    it('accepts email input', async () => {
      const user = userEvent.setup();
      render(<Auth />);
      const emailInput = screen.getByLabelText('Email');

      await user.type(emailInput, 'test@example.com');

      expect(emailInput).toHaveValue('test@example.com');
    });

    it('accepts password input', async () => {
      const user = userEvent.setup();
      render(<Auth />);
      const passwordInput = screen.getByLabelText('Password');

      await user.type(passwordInput, 'TestPassword123');

      expect(passwordInput).toHaveValue('TestPassword123');
    });
  });

  describe('Accessibility', () => {
    it('provides accessible names for both fields', () => {
      render(<Auth />);

      expect(screen.getByRole('textbox', { name: 'Email' })).toBeInTheDocument();
      expect(screen.getByLabelText('Password')).toBeInTheDocument();
    });

    it('provides an enabled sign-in submit button', () => {
      render(<Auth />);

      expect(screen.getByRole('button', { name: 'Sign In' })).toBeEnabled();
    });
  });
});
