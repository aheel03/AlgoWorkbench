import { useMemo, useState } from 'react';
import { Flame, Calendar, Activity, Terminal, FileCode2, PanelsTopLeft } from 'lucide-react';
import type { HeatmapData, HeatmapDay } from './types';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDateLabel(dayKey: string) {
  const [y, m, d] = dayKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
  });
}

function plural(n: number, singular: string, pluralForm = `${singular}s`) {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

function describeDay(day: HeatmapDay) {
  const dateLabel = formatDateLabel(day.date);
  if (!day.total) return `No activity on ${dateLabel}`;
  const parts = [];
  if (day.runs) parts.push(plural(day.runs, 'submission'));
  if (day.codeSaves) parts.push(plural(day.codeSaves, 'code save'));
  if (day.whiteboardSaves) parts.push(plural(day.whiteboardSaves, 'whiteboard save'));
  return `${plural(day.total, 'activity', 'activities')} on ${dateLabel} (${parts.join(', ')})`;
}

export function ActivityHeatmap({ data, year, onYearChange, loading = false }: {
  data: HeatmapData | null; year: number | null; onYearChange: (year: number | null) => void; loading?: boolean;
}) {
  const [focusedDay, setFocusedDay] = useState<HeatmapDay | null>(null);

  const weeks = useMemo(() => {
    if (!data) return [];
    const cols: HeatmapDay[][] = [];
    for (let i = 0; i < data.days.length; i += 7) cols.push(data.days.slice(i, i + 7));
    return cols;
  }, [data]);

  const monthMarkers = useMemo(() => {
    const labels: { index: number; label: string }[] = [];
    let lastMonth = '';
    weeks.forEach((week, index) => {
      const firstInRange = week.find(d => d.inRange);
      if (!firstInRange) return;
      const monthKey = firstInRange.date.slice(0, 7);
      if (monthKey !== lastMonth) {
        const monthIdx = Number(firstInRange.date.slice(5, 7)) - 1;
        if (!labels.length || index - labels[labels.length - 1].index >= 3) {
          labels.push({ index, label: MONTHS[monthIdx] });
        }
        lastMonth = monthKey;
      }
    });
    return labels;
  }, [weeks]);

  if (!data) return null;

  const { summary } = data;
  const periodLabel = data.year ? `in ${data.year}` : 'in the last 12 months';

  return (
    <section className="panel heatmap-panel" aria-label="Activity heatmap">
      <div className="panel-header heatmap-header">
        <h2>
          <Activity size={16} />
          <span>{plural(summary.totalActivities, 'activity', 'activities')} {periodLabel}</span>
        </h2>
        <div className="heatmap-controls">
          <label className="sr-only" htmlFor="heatmap-year-select">Activity period</label>
          <select
            id="heatmap-year-select"
            aria-label="Activity period"
            value={year === null ? 'rolling' : String(year)}
            disabled={loading}
            onChange={e => onYearChange(e.target.value === 'rolling' ? null : Number(e.target.value))}
          >
            <option value="rolling">Last 12 months</option>
            {data.availableYears.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
      </div>

      <div className="heatmap-stats">
        <div className="heatmap-stat"><Terminal size={14} className="accent" /><span><strong>{summary.totalRuns}</strong> submissions</span></div>
        <div className="heatmap-stat"><FileCode2 size={14} className="accent" /><span><strong>{summary.totalCodeSaves}</strong> code saves</span></div>
        <div className="heatmap-stat"><PanelsTopLeft size={14} className="purple-text" /><span><strong>{summary.totalWhiteboardSaves}</strong> board saves</span></div>
        <div className="heatmap-stat"><Calendar size={14} className="muted" /><span><strong>{summary.activeDays}</strong> active days</span></div>
        <div className="heatmap-stat"><Flame size={14} className="warning-text" /><span><strong>{summary.currentStreak}d</strong> streak (best {summary.longestStreak}d)</span></div>
      </div>

      <div className="heatmap-scroll">
        <div className="heatmap-frame" style={{ gridTemplateColumns: `34px repeat(${weeks.length}, 13px)` }}>
          <div className="heatmap-corner" />
          <div className="heatmap-months" style={{ gridColumn: `2 / span ${weeks.length}` }}>
            {monthMarkers.map(m => (
              <span key={`${m.index}-${m.label}`} style={{ gridColumnStart: m.index + 1 }}>{m.label}</span>
            ))}
          </div>

          <div className="heatmap-weekdays" aria-hidden="true">
            <span />
            <span>Mon</span>
            <span />
            <span>Wed</span>
            <span />
            <span>Fri</span>
            <span />
          </div>

          <div
            className="heatmap-grid"
            style={{ gridTemplateColumns: `repeat(${weeks.length}, 13px)` }}
            role="grid"
            aria-label="Daily activity calendar"
          >
            {weeks.map((week, colIndex) => (
              <div className="heatmap-week" key={colIndex} role="row">
                {week.map(day => (
                  <button
                    key={day.date}
                    type="button"
                    className={`heatmap-cell level-${day.level} ${day.inRange ? '' : 'outside'}`}
                    data-date={day.date}
                    data-count={day.total}
                    data-level={day.level}
                    aria-label={day.inRange ? describeDay(day) : `${formatDateLabel(day.date)} outside selected range`}
                    title={day.inRange ? describeDay(day) : undefined}
                    disabled={!day.inRange}
                    onMouseEnter={() => day.inRange && setFocusedDay(day)}
                    onFocus={() => day.inRange && setFocusedDay(day)}
                    onMouseLeave={() => setFocusedDay(current => current?.date === day.date ? null : current)}
                    onBlur={() => setFocusedDay(current => current?.date === day.date ? null : current)}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="heatmap-footer">
        <span className="heatmap-readout" aria-live="polite">
          {focusedDay ? describeDay(focusedDay) : 'Hover or focus a day to inspect activity counts.'}
        </span>
        <div className="heatmap-legend" aria-label="Activity intensity scale">
          <span>Less</span>
          {[0, 1, 2, 3, 4].map(level => <i key={level} className={`heatmap-cell level-${level}`} aria-hidden="true" />)}
          <span>More</span>
        </div>
      </div>
    </section>
  );
}
