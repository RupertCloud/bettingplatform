import AccountView from './AccountView';

export const metadata = { title: 'My account' };

export default function AccountPage() {
  return (
    <div className="narrow">
      <h1 className="page-title">My account</h1>
      <AccountView />
    </div>
  );
}
