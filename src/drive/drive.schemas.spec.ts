import { createImportSchema, folderRefSchema } from './drive.schemas.js';

describe('folderRefSchema', () => {
  const id = '1AbC-dEf_GhIjKlMnOpQ';

  it('accepts a folder id or a folder link', () => {
    expect(folderRefSchema.parse(id)).toBe(id);
    expect(
      folderRefSchema.parse(
        `https://drive.google.com/drive/u/0/folders/${id}?usp=sharing`,
      ),
    ).toBe(id);
  });

  it('rejects anything that could change a Drive search query', () => {
    expect(folderRefSchema.safeParse(`${id}' or '1'='1`).success).toBe(false);
  });
});

describe('createImportSchema', () => {
  it('requires the licence fields and defaults to the top folder only', () => {
    const body = {
      connectionId: crypto.randomUUID(),
      folder: '1AbC-dEf_GhIjKlMnOpQ',
      license: 'Party-owned',
      rightsHolder: 'Party IT cell',
    };
    expect(createImportSchema.parse(body).recursive).toBe(false);
    expect(createImportSchema.safeParse({ ...body, license: '' }).success).toBe(
      false,
    );
  });
});
