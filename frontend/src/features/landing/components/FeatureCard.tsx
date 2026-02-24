import { Card, CardContent } from "../../../components/ui/card";

/** Props for a single feature highlight card on the landing page. */
interface FeatureCardProps {
  title: string;
  description: string;
  /** 1-based display number shown above the title (renders as "01", "02", etc.). */
  index: number;
}

/** Numbered feature highlight card, used in the landing page grid. */
export const FeatureCard: React.FC<FeatureCardProps> = ({ title, description, index }) => (
  <Card className="border-white/10 bg-black">
    <CardContent className="p-8">
      <span className="mb-5 block text-xl text-purple-400/80">0{index}</span>
      <h3 className="landing-space-font mb-3 text-lg font-bold tracking-wide text-white">{title}</h3>
      <p className="text-sm leading-relaxed text-white/55">{description}</p>
    </CardContent>
  </Card>
);
