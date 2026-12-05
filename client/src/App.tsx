import { useNotificationsSync } from "./modules/user";
import AppRoutes from "./routes/AppRoutes";

function App() {
  useNotificationsSync();
  return <AppRoutes />;
}

export default App;
