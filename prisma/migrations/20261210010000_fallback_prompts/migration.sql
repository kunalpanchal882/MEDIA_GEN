-- Fallback prompts: one ready image prompt per design, five per poster type, used when no catalog template fits a
-- creation request. {placeholders} are filled from the request; a line whose placeholder has no value is dropped, and a
-- line starting "[if no person]" is kept only when no person photo is given.

-- CreateTable
CREATE TABLE "catalog"."fallback_prompts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "aspect_ratio" TEXT NOT NULL DEFAULT '4:5',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "times_used" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fallback_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fallback_prompts_type_name_key" ON "catalog"."fallback_prompts"("type", "name");
CREATE INDEX "fallback_prompts_type_active_idx" ON "catalog"."fallback_prompts"("type", "active");

-- AlterTable
ALTER TABLE "catalog"."creations" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'template',
ADD COLUMN "alignment" JSONB,
ADD COLUMN "fallback_prompt_id" UUID;

-- AddForeignKey
ALTER TABLE "catalog"."creations" ADD CONSTRAINT "creations_fallback_prompt_id_fkey" FOREIGN KEY ("fallback_prompt_id") REFERENCES "catalog"."fallback_prompts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Seed: 5 designs for each of festive, birthday, death_anniversary and news.
INSERT INTO "catalog"."fallback_prompts" ("type", "name", "description", "prompt", "sort") VALUES

-- FESTIVE ---------------------------------------------------------------------------------------------------------
('festive', 'Diya glow', 'Warm night scene: rows of lit diyas, golden bokeh, maroon-to-saffron gradient. Best for Diwali, Dev Deepawali, Kartik and other festivals of light; works for most Hindu festivals.', $$A festival greeting poster for {occasion}, vertical.
Background: a smooth gradient from deep maroon at the top to warm saffron at the bottom, with soft golden bokeh lights and a faint gold mandala pattern behind the text at low opacity.
Foreground: a neat row of glowing clay diyas with small steady flames along the bottom edge, with a few marigold flowers between them; warm light spilling upward.
Motifs true to {occasion} only; never mix in another festival's symbols.
Upper half, centred, large elegant festive lettering in gold with a subtle glow, in {language}: "{headline}"
Below it, smaller, in cream: "{subline}"
Centre-right, from the chest up, softly lit by the diya glow: {person}
Bottom strip, small and clean, above the diyas: "{sender}"$$, 1),

('festive', 'Rangoli mandala', 'Bright and joyful: a large symmetric rangoli mandala on an ivory background in festival colours. Suits Diwali, Pongal, Makar Sankranti, Gudi Padwa, Onam, Navratri.', $$A festival greeting poster for {occasion}, vertical.
Background: clean warm ivory with very light paper texture.
Centre: a large, perfectly symmetric rangoli mandala in vivid festival colours (magenta, saffron, turquoise, yellow, white dots), crisp and detailed like real powder rangoli seen from above; its pattern and small motifs suit {occasion}.
Small decorative corner flourishes in the same colours; generous empty space around the text.
Top, centred, large bold festive lettering in deep magenta, in {language}: "{headline}"
Below the title, in saffron: "{subline}"
Lower left, from the waist up, standing in front of the rangoli edge: {person}
Bottom, centred, small dark text on a thin saffron ribbon: "{sender}"$$, 2),

('festive', 'Marigold toran frame', 'Traditional doorway look: marigold and mango-leaf toran across the top, garlands down the sides, warm yellow background. Suits Ganesh Chaturthi, Gudi Padwa, Navratri, Dussehra, any puja festival.', $$A festival greeting poster for {occasion}, vertical.
Frame: a traditional toran of orange and yellow marigolds with green mango leaves hanging across the top edge, and marigold garlands running down both sides, photo-real and crisp.
Background inside the frame: warm golden yellow with a soft radial light from the centre and a faint traditional pattern.
Include one small, respectful symbol true to {occasion} near the top centre (for example a kalash, a swastik, an Om, a gudi, a crescent, a lamp, as fits the festival); deities, if any, shown respectfully and simply.
Centre, large lettering in deep red with a thin gold outline, in {language}: "{headline}"
Under it, in dark brown: "{subline}"
Lower right, from the chest up, inside the frame: {person}
Bottom centre, small, on a cream band: "{sender}"$$, 3),

('festive', 'Modern flat festive', 'Contemporary flat-illustration style: one bold symbol of the festival on a solid colour with simple geometric shapes. Suits any festival, including Eid, Christmas, Guru Nanak Jayanti, Independence Day.', $$A modern, minimal festival greeting poster for {occasion}, vertical, in clean flat vector illustration style.
Background: one solid rich colour that suits {occasion}, with two or three soft geometric shapes (circles, arcs) in lighter tints.
One bold, simple flat illustration of the main symbol of {occasion} (for example a diya, a crescent moon and lantern, a kite, a tricolour flag, a star, a pichkari with colour splash), placed in the upper half, perfectly drawn with clean edges.
Below the illustration, large modern sans-serif lettering in white, in {language}: "{headline}"
Smaller line under it in a light tint: "{subline}"
Bottom left, from the chest up, cut out cleanly with a thin white outline: {person}
Bottom right, small white text: "{sender}"$$, 4),

('festive', 'Royal gold ornament', 'Premium and elegant: dark emerald or navy background with gold-foil filigree borders and a central ornate medallion. Suits any major festival when a formal, premium greeting is wanted.', $$A premium, elegant festival greeting poster for {occasion}, vertical.
Background: deep emerald green (or deep navy if it suits {occasion} better) with a subtle damask texture.
Ornament: a fine gold-foil filigree border around the whole poster and an ornate gold medallion behind the title, crisp and symmetric, with a gentle metallic sheen.
Small motifs true to {occasion} worked into the gold ornament, nothing from other festivals.
Centre, large classic serif or calligraphic lettering in gold foil, in {language}: "{headline}"
Below, in ivory: "{subline}"
Lower centre, from the chest up, framed by a thin gold arch: {person}
Bottom, small ivory text between two short gold lines: "{sender}"$$, 5),

-- BIRTHDAY --------------------------------------------------------------------------------------------------------
('birthday', 'Floral celebration', 'Warm and colourful: fresh flowers around the name, soft peach background, gold sparkles. A safe, friendly choice for any birthday wish.', $$A birthday wish poster, vertical.
Background: soft peach to warm cream gradient with gentle light and small gold sparkles.
Lush fresh flowers (roses, marigolds, small white blossoms) with green leaves arranged in the top corners and along the bottom, crisp and photo-real.
Top, centred, festive script lettering in deep rose with a thin gold outline, in {language}: "{headline}"
Centre, the hero text, very large bold lettering in deep maroon: "{name}"
Below the name, smaller: "{subline}"
Centre, from the chest up, inside a soft circular glow ringed with small flowers: {person}
Bottom, small, on a thin gold ribbon: "{sender}"$$, 1),

('birthday', 'Gold confetti elegant', 'Classy and premium: black or deep navy background with gold confetti, gold foil lettering and soft spotlight. For leaders, elders and formal wishes.', $$An elegant birthday wish poster, vertical.
Background: deep navy fading to black, with a soft spotlight in the centre and falling gold foil confetti and tiny bokeh lights.
A thin gold geometric frame with rounded corners inset from the edges.
Top, centred, refined gold script lettering, in {language}: "{headline}"
Centre, the hero text, large bold gold-foil serif lettering: "{name}"
Under it, in soft white: "{subline}"
Centre, from the chest up, softly lit by the spotlight, with a subtle gold rim light: {person}
Bottom centre, small white text between two short gold lines: "{sender}"$$, 2),

('birthday', 'Balloon pastel', 'Cheerful and light: pastel background with glossy balloons, bunting and a small cake. For a friendly, youthful wish.', $$A cheerful birthday wish poster, vertical.
Background: soft pastel gradient (mint to light lavender) with a few fluffy clouds.
Glossy balloons in pastel pink, sky blue, mint and gold floating in the upper corners, a string of triangular bunting across the top, and a small neat birthday cake with lit candles near the bottom.
Clean, bright, well-lit, like a professional greeting card.
Top, playful rounded lettering in deep pink, in {language}: "{headline}"
Middle, the hero text, very large bold rounded lettering in navy: "{name}"
Below, smaller: "{subline}"
Centre, from the chest up, cut out cleanly with a white outline: {person}
Bottom, small text on a white pill-shaped label: "{sender}"$$, 3),

('birthday', 'Royal portrait frame', 'Respectful and grand: saffron and maroon background, ornate gold frame, marigold garland. Suited to wishing a leader or senior person.', $$A grand, respectful birthday wish poster, vertical.
Background: rich saffron fading to deep maroon with soft radial light and a faint traditional pattern.
An ornate gold oval frame in the upper centre, decorated with a marigold garland and small rose buds; rays of soft light behind it.
Inside the oval frame, from the chest up, dignified and well lit: {person}
[if no person] The oval frame holds a softly glowing gold lotus emblem.
Below the frame, festive lettering in gold with a dark outline, in {language}: "{headline}"
Then the hero text, very large bold white lettering with a soft shadow: "{name}"
Under it, smaller, in cream: "{subline}"
Bottom band in deep maroon with small gold text: "{sender}"$$, 4),

('birthday', 'Sunrise modern', 'Modern and fresh: bright sunrise gradient with clean geometric shapes and bold sans-serif type. For a contemporary social-media wish.', $$A modern birthday wish poster, vertical, in clean graphic design style.
Background: a bright sunrise gradient from warm orange at the bottom to soft pink and light blue at the top, with large soft circles and thin line shapes.
Simple flat accents: a few stars and small sparkles in white and gold, nothing cluttered.
Top left, bold modern sans-serif lettering in white, in {language}: "{headline}"
Hero text, very large, heavy weight, white with a soft shadow: "{name}"
Below, smaller white: "{subline}"
Right side, from the waist up, cut out cleanly over a large soft circle: {person}
Bottom left, small white text: "{sender}"$$, 5),

-- DEATH ANNIVERSARY -----------------------------------------------------------------------------------------------
('death_anniversary', 'Garlanded portrait', 'The classic tribute: the person''s framed photo with a sandalwood-coloured marigold garland on a calm white and grey background, lit diya below.', $$A respectful tribute poster for a death anniversary, vertical, calm and dignified.
Background: soft white fading to light grey with a very faint lotus pattern; quiet, no bright colours.
Upper centre: a classic rectangular wooden photo frame with a fresh white and orange marigold garland draped over its top corners.
Inside the frame, from the chest up, composed and dignified: {person}
[if no person] The frame holds a softly glowing white lotus on a pale background.
Below the frame: a single lit brass diya with a steady flame and a thin wisp of incense smoke.
Tribute line, large, in deep grey or dark saffron, in {language}: "{headline}"
The name, bold, dark charcoal: "{name}"
Dates, small: "{date}"
A short line, small: "{subline}"
Bottom, small grey text: "{sender}"
Nothing celebratory: no balloons, confetti, sparkles or bright party colours.$$, 1),

('death_anniversary', 'White lotus serenity', 'Serene and minimal: white lotus flowers on still water, soft morning light, lots of white space. A gentle tribute.', $$A serene, minimal tribute poster for a death anniversary, vertical.
Background: soft white and pale grey, with calm still water at the bottom where two or three white lotus flowers and green lotus leaves float, in soft morning light.
Plenty of clean empty space; muted palette of white, grey and soft green with a touch of saffron.
Upper centre, from the chest up, inside a thin soft-grey circular frame with a faint glow: {person}
Tribute line, elegant lettering in dark grey, in {language}: "{headline}"
The name, bold, charcoal: "{name}"
Dates, small: "{date}"
Short line, small, soft grey: "{subline}"
Bottom, small text: "{sender}"
Quiet and dignified: nothing celebratory.$$, 2),

('death_anniversary', 'Diya and incense', 'Warm but solemn: dark background, a single glowing diya, incense smoke and marigold petals. Suits a shraddhanjali at night or a remembrance.', $$A solemn tribute poster for a death anniversary, vertical.
Background: deep charcoal fading to black, with a soft warm glow in the lower centre.
Lower centre: one lit brass diya with a steady flame on a few scattered marigold and white jasmine petals; thin wisps of incense smoke rising gently.
Upper centre, from the chest up, in a simple dark frame with a thin white and orange flower garland, softly lit: {person}
Tribute line, warm saffron lettering, in {language}: "{headline}"
The name, bold, off-white: "{name}"
Dates, small, light grey: "{date}"
Short line, small: "{subline}"
Bottom, small light-grey text: "{sender}"
Calm and respectful: no sparkles, confetti or party elements.$$, 3),

('death_anniversary', 'Saffron sober', 'Respectful saffron and white: a muted saffron band, a white panel for the photo and text, a small rose garland. For political leaders and public figures.', $$A respectful tribute poster for a death anniversary of a public figure, vertical.
Layout: a muted saffron band across the top and bottom, a large clean white centre panel, and a thin dark-grey rule above and below the panel.
In the white panel, upper part, from the chest up, inside a simple rectangular frame with a thin rose and marigold garland: {person}
[if no person] The frame holds a softly lit diya on white.
Tribute line on the top saffron band, white lettering, in {language}: "{headline}"
The name, large and bold, dark charcoal, in the white panel: "{name}"
Dates, small, grey: "{date}"
Short line, small: "{subline}"
Bottom saffron band, small white text: "{sender}"
Sober and dignified: no celebration elements.$$, 4),

('death_anniversary', 'Monochrome classic', 'Timeless black-and-white tribute with a single colour accent (a red rose or a saffron flower). Elegant and restrained.', $$A timeless tribute poster for a death anniversary, vertical, in black, white and grey with one small colour accent.
Background: soft light grey with subtle paper texture and a gentle vignette.
Centre, from the chest up, in black-and-white, inside a thin black frame: {person}
[if no person] Inside the thin black frame, a single long-stemmed white flower on soft grey.
One accent only: a single red rose (or a saffron marigold) laid at the lower corner of the frame.
Tribute line, classic serif lettering in black, in {language}: "{headline}"
The name, bold serif, black: "{name}"
Dates, small, dark grey: "{date}"
Short line, small, dark grey: "{subline}"
Bottom, small grey text: "{sender}"
Restrained and dignified: nothing celebratory.$$, 5),

-- NEWS ------------------------------------------------------------------------------------------------------------
('news', 'Breaking banner', 'Bold breaking-news look: red and white banner, dark background, strong headline. For urgent updates, results, victories and announcements.', $$A bold breaking-news style social media post, vertical.
Background: deep navy with subtle diagonal light streaks and a faint world-map or city-grid texture.
Top: a solid red banner with a white label in {language} meaning "Breaking" or "News".
Upper middle: a clean, topical illustration or graphic about {occasion} (an object, symbol, trophy, building, map or icon that fits the news), never a made-up photo of real people or of the event itself.
Headline, very large bold sans-serif in white with key words in yellow, at most two or three lines, in {language}: "{headline}"
Under it, smaller light-grey text: "{subline}"
Lower right, from the chest up, cut out cleanly with a subtle shadow: {person}
Date, small, in a thin white box: "{date}"
Bottom strip in red, small white text: "{sender}"$$, 1),

('news', 'Clean headline card', 'Calm editorial card: white background, a coloured accent bar, a large headline and a small icon. For statements, updates and information posts.', $$A clean editorial news card for social media, vertical.
Background: white with very light grey grid lines and generous margins.
Left edge: a thick accent bar in a strong colour suited to the news (deep blue by default, green for good news, saffron for public events).
Upper area: one simple flat icon or small illustration about {occasion}, crisp and modern.
Headline, large bold sans-serif in near-black, left-aligned, in {language}: "{headline}"
Below, regular weight, dark grey, left-aligned: "{subline}"
Lower right, from the chest up, inside a rounded-rectangle photo card with a thin accent-colour border: {person}
Date, small, accent colour: "{date}"
Bottom, small grey text after a thin divider line: "{sender}"$$, 2),

('news', 'Split layout update', 'Two-part layout: an image or illustration half and a solid-colour text half. For development work, inaugurations, campaign updates.', $$A modern news update poster, vertical, split into two parts.
[if no person] Top half: a clean, bright illustration or photo-real scene about {occasion} (for example a road, a building, a hospital, a school, a stadium, a farm, a trophy), well lit and professional, with no made-up recognisable people.
Top half, from the waist up, against a softly blurred background that suits {occasion}: {person}
Bottom half: a solid deep-blue panel with a thin saffron line along its top edge.
Headline in the bottom panel, large bold white sans-serif, in {language}: "{headline}"
Under it, smaller light-blue text: "{subline}"
Date, small white, bottom left: "{date}"
Small white text, bottom right: "{sender}"$$, 3),

('news', 'Announcement ribbon', 'Formal announcement: cream background, a ribbon seal, classic layout. For public notices, invitations to events, appointments and official messages.', $$A formal announcement poster, vertical.
Background: warm cream with a thin double-line border in deep navy and small corner ornaments.
Top centre: a deep-navy ribbon banner with a gold edge carrying the word for "Announcement" in {language}.
Below it, a small flat emblem or icon about {occasion}, simple and crisp.
Headline, large bold serif lettering in deep navy, centred, in {language}: "{headline}"
Details, regular weight, dark grey, centred: "{subline}"
Date, bold, inside a small gold-bordered box: "{date}"
Centre, from the chest up, inside a circular frame with a thin gold border: {person}
Bottom, small navy text above the border: "{sender}"$$, 4),

('news', 'Victory celebration', 'High-energy good-news design: stadium-style lights, confetti and a trophy or flag. For wins, results, records and achievements (sports, elections, awards).', $$A high-energy good-news celebration poster about {occasion}, vertical.
Background: dark blue with bright stadium-style light beams from the top, golden confetti falling and a soft glow in the centre.
Centre: a clean, shining illustration that fits the achievement (for example a gold trophy, a medal, a cricket bat and ball, a waving national flag, a victory symbol), crisp and well drawn; never a made-up photo of real players or a real event.
Headline, very large heavy sans-serif lettering in gold with a white inner glow, in {language}: "{headline}"
Under it, bold white: "{subline}"
Lower left, from the chest up, cheering pose kept as in the photo, cut out cleanly: {person}
Date, small white: "{date}"
Bottom strip, small white text on deep blue: "{sender}"$$, 5);
