export const THEME_KEY = "evspot-theme";

/** Runs in <head>, before the first paint, so the page already has the right theme. See ThemeProvider for the rest. */
export const themeInitScript = `(function(){try{var t=localStorage.getItem("${THEME_KEY}")||"system";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.classList.toggle("dark",d)}catch(e){}})()`;
