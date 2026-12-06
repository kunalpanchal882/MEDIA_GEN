import type { Extraction } from '../api.js';
import type {
  DesignRecipe,
  DesignRecipeV3,
} from '../../../src/library/poster-analysis.schema.js';
import { color, statusColor } from '../theme.js';

const percent = (value: number | null) =>
  value === null ? '-' : `${Math.round(value * 100)}%`;

/** One extraction: its status, then the poster analysis in readable sections. */
export function AnalysisView({ extraction }: { extraction: Extraction }) {
  const { analysis } = extraction;
  return (
    <box flexDirection="column" gap={1}>
      <text>
        <strong>Version {extraction.version}</strong>
        {'  '}
        <span fg={statusColor(extraction.status)}>{extraction.status}</span>
        {extraction.model ? `  ·  ${extraction.model}` : ''}
        {extraction.durationMs ? `  ·  ${(extraction.durationMs / 1000).toFixed(1)}s` : ''}
      </text>
      {extraction.statusReason && (
        <text fg={color.error}>{extraction.statusReason}</text>
      )}
      {analysis && (
        <box flexDirection="column" gap={1}>
          <text>
            Confidence {percent(extraction.confidence)}
            {extraction.needsReview && (
              <span fg={color.warn}>
                {'  '}needs review: {analysis.quality.review_reasons.join(', ')}
              </span>
            )}
          </text>
          <text>
            <strong>{analysis.tags.poster_type}</strong> · {analysis.tags.mood} ·{' '}
            {analysis.canvas.aspect_ratio} {analysis.canvas.orientation} ·{' '}
            {analysis.tags.languages.join('+')}
          </text>
          <text fg={color.muted}>{analysis.tags.overall_style}</text>
          <text>
            Palette{' '}
            {[...analysis.palette.dominant, ...analysis.palette.accent].map((hex) => (
              <span key={hex} fg={hex}>
                ██{' '}
              </span>
            ))}
            {analysis.palette.background_type}
            {analysis.palette.gradient_direction ? ` (${analysis.palette.gradient_direction})` : ''}
          </text>
          <text>
            Layout: {analysis.composition.layout_pattern} · {analysis.composition.balance} ·{' '}
            {analysis.composition.whitespace} whitespace · text{' '}
            {percent(analysis.composition.text_to_image_ratio)}
          </text>
          <box flexDirection="column">
            <text>
              <strong>Zones</strong> (reading order: {analysis.reading_order.join(' → ')})
            </text>
            {analysis.zones.map((zone) => (
              <text key={zone.id}>
                <span fg={color.accent}>{zone.id.padEnd(4)}</span>
                {zone.role.padEnd(17)}
                <span fg={color.muted}>[{zone.bbox.map((v) => v.toFixed(2)).join(', ')}]</span>
                {zone.text?.content ? `  "${zone.text.content}"` : ''}
                {zone.text?.low_confidence ? <span fg={color.warn}> (unsure)</span> : ''}
              </text>
            ))}
          </box>
          {analysis.people.length > 0 && (
            <box flexDirection="column">
              <text>
                <strong>People</strong>
              </text>
              {analysis.people.map((person) => (
                <text key={person.zone_id}>
                  {person.zone_id}: {person.role}, {person.crop}, {person.relative_size},
                  facing {person.facing}
                  {person.is_cutout_on_background ? ', cutout' : ''} · {person.position_note}
                </text>
              ))}
            </box>
          )}
          {analysis.decor.length > 0 && (
            <text>Decor: {analysis.decor.map((item) => item.type).join(', ')}</text>
          )}
          {'design' in analysis && <RecipeView recipe={analysis.design} />}
        </box>
      )}
    </box>
  );
}

/** The v2/v3 design recipe: the layout type, how the hero appears, and (v3) what a new poster needs. */
function RecipeView({ recipe }: { recipe: DesignRecipe | DesignRecipeV3 }) {
  const v3 = 'requirements' in recipe ? recipe : null;
  return (
    <box flexDirection="column">
      <text>
        <strong>Recipe</strong> <span fg={color.accent}>{recipe.archetype}</span> · hero{' '}
        {recipe.hero.subject} ×{recipe.hero.appearances}
        {recipe.title ? ` · title ${recipe.title.style}` : ''}
      </text>
      {recipe.hero.instances.map((instance) => (
        <text key={instance.zone_id}>
          {'  '}
          {instance.zone_id}: {instance.treatment}, {instance.pose}, {instance.scale}, {instance.edge}
          {'shot' in instance
            ? ` · ${instance.shot}, ${instance.expression}, ${instance.attire}`
            : ''}
        </text>
      ))}
      <text fg={color.muted}>
        {'  '}Background: {recipe.background.description}
      </text>
      {v3 && (
        <>
          {v3.background.layout.map((item, index) => (
            <text key={index}>
              {'  '}
              {item.element}: {item.tone}, {item.relation}
              {item.crosses_face ? <span fg={color.warn}> · crosses a face</span> : ''}
            </text>
          ))}
          <text>
            {'  '}Type: {v3.type_system.map((entry) => `${entry.meaning}(${entry.block})`).join(', ')}
          </text>
          <text>
            {'  '}
            <strong>Needs</strong> {v3.requirements.main_person_photos} photo(s) of the person,{' '}
            {v3.requirements.sender_photos} sender, {v3.requirements.supporting_leader_photos}{' '}
            leader portraits, {v3.requirements.logos} logo(s); texts:{' '}
            {v3.requirements.needs.join(', ')}
          </text>
        </>
      )}
    </box>
  );
}
