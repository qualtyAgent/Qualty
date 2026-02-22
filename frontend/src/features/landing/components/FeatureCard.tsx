import React from "react";


import { Card, CardContent } from "../../../components/ui/card";

interface FeatureCardProps {
  title: string;
  description: string;
  index: number;
}

export const FeatureCard: React.FC<FeatureCardProps> = ({ title, description, index }) => (
  <Card className="border-white/15 bg-black">
    <CardContent className="p-8">
      <p className="mb-6 text-xl text-purple-400">0{index}</p>
      <h3 className="landing-space-font mb-3 text-lg font-bold tracking-wide text-white">{title}</h3>
      <p className="text-sm leading-relaxed text-white/65">{description}</p>
    </CardContent>
  </Card>
);
