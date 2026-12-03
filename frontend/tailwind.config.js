/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        themeBg: '#f4f4f5',
        themePanel: '#ffffff',
        themeBorder: '#e4e4e7',
        themeText: '#18181b',
        themeMuted: '#71717a',
      },
    },
  },
  plugins: [],
};