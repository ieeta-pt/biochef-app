import CssBaseline from '@mui/material/CssBaseline';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './app/App';
import { SettingsFailed } from './app/SettingsFailed';
import { NotificationProvider } from './contexts/NotificationContext';
import { ValidationErrorsProvider } from './contexts/ValidationErrorsContext';
import "./ui/theme.css";
import { TourProvider } from './contexts/TourContext';
import { comesFromLogin, finishLogin } from './services/login/login';
import { loadSettings } from './services/settings';
import { Spinner } from './ui/Spinner';

const theme = createTheme({
  palette: {
    mode: 'light',
    primary: {
      main: '#009688', // Teal
    },
    secondary: {
      main: '#ff5722', // Deep Orange
    },
    background: {
      default: '#f5f5f5',
    },
  },
  typography: {
    fontFamily: '"Roboto", "Helvetica", "Arial", sans-serif',
  },
});

const root = ReactDOM.createRoot(document.getElementById('root'));

function editor() {
  return (
    <React.StrictMode>
      <ThemeProvider theme={theme}>
        <NotificationProvider>
          <ValidationErrorsProvider>
            <TourProvider>
              <CssBaseline />
              <App />
            </TourProvider>
          </ValidationErrorsProvider>
        </NotificationProvider>
      </ThemeProvider>
    </React.StrictMode>
  );
}

// The addresses of the registries and services come from the server, so nothing is drawn before them.
let attempt = 0;
function start() {
  attempt += 1;
  loadSettings().then(
    async (loaded) => {
      // Coming back from LS Login, the address is cleaned and the login checked before the editor is drawn.
      if (loaded.studies && comesFromLogin()) {
        root.render(<Spinner label="Signing you in" />);
        await finishLogin().catch((error) => console.warn(error));
      }
      root.render(editor());
    },
    // A new key each time, so a failed retry is read out again and does not look like nothing happened.
    (error) => root.render(<SettingsFailed key={attempt} reason={error.message} onRetry={start} />),
  );
}

start();
