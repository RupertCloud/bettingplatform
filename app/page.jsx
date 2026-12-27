import NextStep from '../components/NextStep';
import SportsBoard from '../components/SportsBoard';

export default function Home() {
  return (
    <>
      <NextStep />
      <h1 className="page-title">Upcoming matches</h1>
      <SportsBoard />
    </>
  );
}
