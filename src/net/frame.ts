/** True inside a Discord Activity. Separate from discord.ts so that asking does not pull in the SDK. */
export const isDiscord = (): boolean => typeof location !== 'undefined' && new URLSearchParams(location.search).has('frame_id');
