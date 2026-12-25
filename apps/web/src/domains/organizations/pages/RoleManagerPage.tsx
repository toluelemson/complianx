import { Navigate } from 'react-router-dom';

export default function RoleManagerPage() {
  return <Navigate to="/company?tab=members" replace />;
}
