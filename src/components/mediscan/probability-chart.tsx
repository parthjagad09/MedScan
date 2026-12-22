import { Bar, BarChart, Cell, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts";
import { formatPercent } from "@/lib/modules";

export function ProbabilityChart({
  probabilities,
  prediction,
}: {
  probabilities: Record<string, number>;
  prediction: string;
}) {
  const data = Object.entries(probabilities)
    .map(([label, value]) => ({ label, value }))
    .sort((a, b) => b.value - a.value);

  if (!data.length) {
    return (
      <p className="text-sm text-muted-foreground">
        The diagnosis server did not return class probabilities for this scan.
      </p>
    );
  }

  return (
    <div style={{ height: Math.max(120, data.length * 56) }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 56, bottom: 0, left: 0 }}>
          <XAxis type="number" domain={[0, 100]} hide />
          <YAxis
            type="category"
            dataKey="label"
            width={130}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--foreground)", fontSize: 13 }}
          />
          <Bar
            dataKey="value"
            radius={8}
            barSize={22}
            background={{ fill: "var(--muted)", radius: 8 }}
            isAnimationActive={false}
          >
            {data.map((item) => (
              <Cell
                key={item.label}
                fill={item.label === prediction ? "var(--chart-1)" : "var(--chart-4)"}
              />
            ))}
            <LabelList
              dataKey="value"
              position="right"
              formatter={(value: number) => formatPercent(value)}
              style={{ fill: "var(--foreground)", fontSize: 13, fontWeight: 600 }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
