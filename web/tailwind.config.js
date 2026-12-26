/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      // Palette is bound to the :root tokens in globals.css — no hex in components.
      colors: {
        gold: {
          DEFAULT: "rgb(var(--j-gold-rgb) / <alpha-value>)",
          hi: "rgb(var(--j-gold-hi-rgb) / <alpha-value>)",
          dim: "rgb(var(--j-gold-dim-rgb) / <alpha-value>)",
          ink: "rgb(var(--j-ink-gold-rgb) / <alpha-value>)",
        },
        stage: {
          DEFAULT: "rgb(var(--j-blue-rgb) / <alpha-value>)",
          deep: "rgb(var(--j-blue-deep-rgb) / <alpha-value>)",
          ink: "rgb(var(--j-ink-rgb) / <alpha-value>)",
        },
        verdict: {
          correct: "rgb(var(--j-correct-rgb) / <alpha-value>)",
          wrong: "rgb(var(--j-wrong-rgb) / <alpha-value>)",
        },
        timer: "rgb(var(--j-timer-rgb) / <alpha-value>)",
      },
      fontFamily: {
        display: ["Bitter", "Georgia", "serif"],
        value: ["Oswald", "Impact", "sans-serif"],
      },
    },
  },
  plugins: [],
};
