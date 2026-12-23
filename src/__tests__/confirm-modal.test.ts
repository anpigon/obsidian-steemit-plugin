import type SteemitPlugin from '../main';
import { SubmitConfirmModal } from '../ui/submit_confirm_modal';

// The obsidian package ships types only, so the runtime parts are stubbed here.
jest.mock(
  'obsidian',
  () => ({
    Modal: class {},
    Setting: class {},
    Notice: class {},
  }),
  { virtual: true },
);

const subscribed = [{ name: 'hive-1', title: 'Subscribed', role: 'guest', context: '' }];

function categories(category: string, getMyCommunities: () => Promise<unknown>) {
  const plugin = { client: { getMyCommunities } };
  const post = { category, permlink: 'p', title: 't', body: 'b', tags: 'a' };
  const modal = new SubmitConfirmModal(plugin as unknown as SteemitPlugin, post, jest.fn());
  return modal.getCommunityCategories(category);
}

const loaded = async () => subscribed;
const failing = async () => {
  throw new Error('offline');
};

describe('community options', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it.each([
    ['hive-101145', 'hive-101145'],
    ['kr', 'My blog (kr)'],
  ])('keeps %s when the list cannot be loaded', async (category, label) => {
    expect(await categories(category, failing)).toEqual({ '': 'My blog', [category]: label });
  });

  it.each([
    ['hive-101145', 'hive-101145'],
    ['kr', 'My blog (kr)'],
    ['hive-mind', 'My blog (hive-mind)'],
    ['hive-1', 'Subscribed'],
  ])('labels the current category %s', async (category, label) => {
    expect(await categories(category, loaded)).toEqual({
      '': 'My blog',
      'hive-1': 'Subscribed',
      [category]: label,
    });
  });

  it('offers only the blog and the communities without a category', async () => {
    expect(await categories('', loaded)).toEqual({ '': 'My blog', 'hive-1': 'Subscribed' });
    expect(await categories('', failing)).toEqual({ '': 'My blog' });
  });
});
