import React from 'react';
import { render, screen, userEvent } from '@testing-library/react-native';
import { useStore, type AppStore } from '../../store/AppStore';
import { deleteLibraryCourse, mergeLibraryCourses, searchLibrary, type LibraryMatch } from '../../sync/library';
import CourseLibraryScreen from '../course-library';

const mockRouter = { back: jest.fn(), push: jest.fn() };

jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock('../../store/AppStore', () => ({ useStore: jest.fn() }));
jest.mock('../../sync/library', () => ({
  SEARCH_MIN: 2,
  SEARCH_DELAY_MS: 400,
  searchLibrary: jest.fn(),
  deleteLibraryCourse: jest.fn(),
  mergeLibraryCourses: jest.fn(),
}));

const kept: LibraryMatch = { id: 'keep', name: 'Cedar Ridge', location: null, km: null, tees: ['White', 'Blue'] };
const duplicate: LibraryMatch = { id: 'dup', name: 'Cedar Ridge GC', location: null, km: null, tees: ['White'] };

function storeWith(isAdmin: boolean) {
  (useStore as jest.Mock).mockReturnValue({ isAdmin } as unknown as AppStore);
}

beforeEach(() => {
  jest.clearAllMocks();
  (searchLibrary as jest.Mock).mockResolvedValue([kept, duplicate]);
  (deleteLibraryCourse as jest.Mock).mockResolvedValue(undefined);
  (mergeLibraryCourses as jest.Mock).mockResolvedValue(undefined);
});

it('is the admin\'s alone', async () => {
  storeWith(false);
  await render(<CourseLibraryScreen />);
  expect(screen.getByText('Only the admin deletes and merges library courses.')).toBeOnTheScreen();
  expect(screen.queryByLabelText('Course name')).toBeNull();
});

it('deletes a course the admin finds, after asking', async () => {
  storeWith(true);
  const user = userEvent.setup();
  await render(<CourseLibraryScreen />);
  await user.type(screen.getByLabelText('Course name'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Delete Cedar Ridge GC, White' }));

  expect(screen.getByText(/Delete Cedar Ridge GC \(White\) from the library\?/)).toBeOnTheScreen();
  expect(deleteLibraryCourse).not.toHaveBeenCalled();
  await user.press(screen.getByRole('button', { name: 'Delete Cedar Ridge GC' }));

  expect(deleteLibraryCourse).toHaveBeenCalledWith('dup');
  expect(await screen.findByText('Deleted Cedar Ridge GC.')).toBeOnTheScreen();
});

it('shows the server\'s refusal and keeps the question open', async () => {
  storeWith(true);
  (deleteLibraryCourse as jest.Mock).mockRejectedValue(new Error("Rounds are played on this course, so it can't be deleted. Merge it into another instead."));
  const user = userEvent.setup();
  await render(<CourseLibraryScreen />);
  await user.type(screen.getByLabelText('Course name'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Delete Cedar Ridge, White, Blue' }));
  await user.press(screen.getByRole('button', { name: 'Delete Cedar Ridge' }));

  expect(await screen.findByText("Rounds are played on this course, so it can't be deleted. Merge it into another instead.")).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Delete Cedar Ridge' })).toBeOnTheScreen();
});

it('merges a duplicate into the entry the admin keeps, after naming both', async () => {
  storeWith(true);
  const user = userEvent.setup();
  await render(<CourseLibraryScreen />);
  await user.type(screen.getByLabelText('Course name'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Merge Cedar Ridge GC, White' }));

  await user.type(screen.getByLabelText('Course to keep'), 'cedar');
  const keep = await screen.findByRole('button', { name: 'Keep Cedar Ridge, White, Blue' });
  // The course going is never offered as the one to keep.
  expect(screen.queryByRole('button', { name: 'Keep Cedar Ridge GC, White' })).toBeNull();
  await user.press(keep);

  expect(screen.getByText(/Merge Cedar Ridge GC \(White\) into Cedar Ridge \(White, Blue\)\?/)).toBeOnTheScreen();
  expect(mergeLibraryCourses).not.toHaveBeenCalled();
  await user.press(screen.getByRole('button', { name: 'Merge into Cedar Ridge' }));

  expect(mergeLibraryCourses).toHaveBeenCalledWith('dup', 'keep');
  expect(await screen.findByText('Merged Cedar Ridge GC into Cedar Ridge.')).toBeOnTheScreen();
});

it('says when the search fails or finds nothing, and names a course with no tees', async () => {
  storeWith(true);
  (searchLibrary as jest.Mock)
    .mockRejectedValueOnce(new Error('offline'))
    .mockRejectedValueOnce('no reason')
    .mockResolvedValueOnce([])
    .mockResolvedValue([{ ...duplicate, tees: [] }]);
  const user = userEvent.setup();
  await render(<CourseLibraryScreen />);
  const field = screen.getByLabelText('Course name');
  await user.type(field, 'ce');
  expect(screen.getByText('Looking…')).toBeOnTheScreen();
  expect(await screen.findByText('offline')).toBeOnTheScreen();
  await user.type(field, 'd');
  expect(await screen.findByText('Could not reach the server.')).toBeOnTheScreen();
  await user.type(field, 'a');
  expect(await screen.findByText('No course in the library has that name.')).toBeOnTheScreen();
  await user.type(field, 'r');
  expect(await screen.findByRole('button', { name: 'Delete Cedar Ridge GC, No tees yet' })).toBeOnTheScreen();
});

it('clears what it last did once the admin searches again, and goes back', async () => {
  storeWith(true);
  const user = userEvent.setup();
  await render(<CourseLibraryScreen />);
  await user.type(screen.getByLabelText('Course name'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Delete Cedar Ridge GC, White' }));
  await user.press(screen.getByRole('button', { name: 'Cancel' }));
  expect(deleteLibraryCourse).not.toHaveBeenCalled();

  await user.type(screen.getByLabelText('Course name'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Delete Cedar Ridge GC, White' }));
  await user.press(screen.getByRole('button', { name: 'Delete Cedar Ridge GC' }));
  expect(await screen.findByText('Deleted Cedar Ridge GC.')).toBeOnTheScreen();
  await user.type(screen.getByLabelText('Course name'), 'p');
  expect(screen.queryByText('Deleted Cedar Ridge GC.')).toBeNull();

  await user.press(screen.getByRole('button', { name: 'Back' }));
  expect(mockRouter.back).toHaveBeenCalled();
});

it('lets someone who is not the admin go back', async () => {
  storeWith(false);
  await render(<CourseLibraryScreen />);
  await userEvent.setup().press(screen.getByRole('button', { name: 'Back' }));
  expect(mockRouter.back).toHaveBeenCalled();
});

it("shows the server's refusal of a merge and keeps the question open", async () => {
  storeWith(true);
  (mergeLibraryCourses as jest.Mock).mockRejectedValue(new Error('Only the admin merges courses.'));
  const user = userEvent.setup();
  await render(<CourseLibraryScreen />);
  await user.type(screen.getByLabelText('Course name'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Merge Cedar Ridge GC, White' }));
  await user.type(screen.getByLabelText('Course to keep'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Keep Cedar Ridge, White, Blue' }));
  await user.press(screen.getByRole('button', { name: 'Merge into Cedar Ridge' }));

  expect(await screen.findByText('Only the admin merges courses.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Merge into Cedar Ridge' })).toBeOnTheScreen();
});

it('backs out of a merge without changing anything', async () => {
  storeWith(true);
  const user = userEvent.setup();
  await render(<CourseLibraryScreen />);
  await user.type(screen.getByLabelText('Course name'), 'cedar');
  await user.press(await screen.findByRole('button', { name: 'Merge Cedar Ridge GC, White' }));
  await user.press(screen.getByRole('button', { name: 'Cancel' }));

  expect(screen.getByLabelText('Course name')).toBeOnTheScreen();
  expect(mergeLibraryCourses).not.toHaveBeenCalled();
});
