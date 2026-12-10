import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatPaginator, PageEvent } from '@angular/material/paginator';
import { By } from '@angular/platform-browser';
import { Subject, of, throwError } from 'rxjs';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';

import { SearchModalComponent, SearchModalData, SearchModalResult } from './search-modal.component';

describe('SearchModalComponent', () => {
    let component: SearchModalComponent;
    let fixture: ComponentFixture<SearchModalComponent>;
    let mockDialogRef: jasmine.SpyObj<MatDialogRef<SearchModalComponent>>;
    let mockSearchFunction: jasmine.Spy;

    const mockSearchData: SearchModalData = {
        title: 'Test Search Modal',
        searchPlaceholder: 'Search for items...',
        teamId: 'team-123',
        searchFunction: jasmine.createSpy('searchFunction'),
        columns: [
            {
                key: 'name',
                label: 'Name',
                displayFunction: (item: any) => item.name,
                width: '200px'
            },
            {
                key: 'email',
                label: 'Email',
                displayFunction: (item: any) => item.email
            }
        ],
        selectedItem: null
    };

    const mockSearchResults = {
        items: [
            { id: 1, name: 'John Doe', email: 'john@example.com' },
            { id: 2, name: 'Jane Smith', email: 'jane@example.com' },
            { id: 3, name: 'Bob Johnson', email: 'bob@example.com' }
        ]
    };

    /** Runs change detection and waits for the search resource to load. */
    const load = async () => {
        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();
    };

    /** Runs change detection, which starts the search for the current term and page, without waiting for it. */
    const settle = () => {
        fixture.detectChanges();
    };

    beforeEach(async () => {
        mockDialogRef = jasmine.createSpyObj('MatDialogRef', ['close']);
        mockSearchFunction = jasmine.createSpy('searchFunction').and.returnValue(of(mockSearchResults));
        mockSearchData.searchFunction = mockSearchFunction;

        await TestBed.configureTestingModule({
            imports: [
                SearchModalComponent,
                NoopAnimationsModule
            ],
            providers: [
                { provide: MatDialogRef, useValue: mockDialogRef },
                { provide: MAT_DIALOG_DATA, useValue: mockSearchData }
            ]
        }).compileComponents();

        fixture = TestBed.createComponent(SearchModalComponent);
        component = fixture.componentInstance;
    });

    describe('Component Initialization', () => {
        it('should create', () => {
            expect(component).toBeTruthy();
        });

        it('should initialize with correct data', () => {
            expect(component.data).toEqual(mockSearchData);
            expect(component.columns).toEqual(mockSearchData.columns);
            expect(component.selectedItem).toBeNull();
        });

        it('should initialize with default values', () => {
            expect(component.pageIndex()).toBe(0);
            expect(component.pageSize).toBe(5);
            expect(component.totalCount()).toBe(0);
            expect(component.searchText()).toBe('');
            expect(component.searchTerm()).toBe('');
        });

        it('should search the first page with no term when opened', async () => {
            await load();

            expect(mockSearchFunction).toHaveBeenCalledOnceWith('', 0, 5);
            expect(component.items()).toEqual(mockSearchResults.items);
        });
    });

    describe('Search Functionality', () => {
        it('should search with the current term and page', async () => {
            await load();

            component.searchTerm.set('test');
            component.pageIndex.set(1);
            await load();

            expect(mockSearchFunction).toHaveBeenCalledWith('test', 1, 5);
        });

        it('should show a spinner in place of the results while a search is in flight', async () => {
            const response = new Subject<any>();
            mockSearchFunction.and.returnValue(response);
            settle();

            const list = fixture.debugElement.query(By.css('[data-testid="search-results-table"]'));
            expect(fixture.debugElement.query(By.css('[data-testid="loading"]'))).toBeTruthy();
            expect(list.classes['loading']).toBeTrue();
            expect(fixture.debugElement.query(By.css('[data-testid="no-results"]'))).toBeNull();

            response.next(mockSearchResults);
            response.complete();
            await load();

            expect(fixture.debugElement.query(By.css('[data-testid="loading"]'))).toBeNull();
            expect(list.classes['loading']).toBeFalsy();
        });

        it('should show the items from the results, counting them when there is no total', async () => {
            await load();

            expect(component.items()).toEqual(mockSearchResults.items);
            expect(component.totalCount()).toBe(3);
        });

        it('should use the total count from the results', async () => {
            mockSearchFunction.and.returnValue(of({ ...mockSearchResults, totalCount: 12 }));

            await load();

            expect(component.totalCount()).toBe(12);
        });

        it('should handle search results without items property', async () => {
            mockSearchFunction.and.returnValue(of(mockSearchResults.items));

            await load();

            expect(component.items()).toEqual(mockSearchResults.items);
            expect(component.totalCount()).toBe(3);
        });

        it('should handle search error', async () => {
            const consoleErrorSpy = spyOn(console, 'error');
            mockSearchFunction.and.returnValue(throwError(() => 'Search failed'));

            await load();

            expect(component.items()).toEqual([]);
            expect(component.totalCount()).toBe(0);
            expect(consoleErrorSpy).toHaveBeenCalledWith('Search error:', 'Search failed');
        });

        it('should keep the previous page under the spinner while the next search loads', async () => {
            await load();
            mockSearchFunction.and.returnValue(new Subject());

            component.searchTerm.set('pending');
            settle();

            expect(component.results.isLoading()).toBeTrue();
            expect(component.items()).toEqual(mockSearchResults.items);
        });

        it('should ignore an older response that arrives after a newer search starts', async () => {
            await load();
            const first = new Subject<any>();
            const second = new Subject<any>();
            mockSearchFunction.and.returnValues(first, second);

            component.searchTerm.set('a');
            settle();
            component.searchTerm.set('ab');
            settle();
            second.next({ items: [mockSearchResults.items[1]] });
            first.next({ items: [mockSearchResults.items[0]] });
            await load();

            expect(mockSearchFunction).toHaveBeenCalledWith('a', 0, 5);
            expect(first.observed).toBeFalse();
            expect(component.items()).toEqual([mockSearchResults.items[1]]);
        });
    });

    describe('Search Term Handling', () => {
        it('should debounce search box changes into one search from the first page', fakeAsync(() => {
            settle();
            component.pageIndex.set(2);
            settle();
            mockSearchFunction.calls.reset();

            component.onSearchTermChanged('n');
            component.onSearchTermChanged('ne');
            component.onSearchTermChanged('new');
            expect(component.searchText()).toBe('new');
            tick(299);
            settle();
            expect(mockSearchFunction).not.toHaveBeenCalled();

            tick(1);
            settle();

            expect(component.pageIndex()).toBe(0);
            expect(component.searchTerm()).toBe('new');
            expect(mockSearchFunction).toHaveBeenCalledOnceWith('new', 0, 5);
        }));

        it('should clear the search through the debounce', fakeAsync(() => {
            settle();
            component.onSearchTermChanged('existing search');
            tick(300);
            settle();
            mockSearchFunction.calls.reset();

            component.onSearchCleared();
            expect(component.searchText()).toBe('');
            tick(300);
            settle();

            expect(component.searchTerm()).toBe('');
            expect(mockSearchFunction).toHaveBeenCalledOnceWith('', 0, 5);
        }));
    });

    describe('Pagination', () => {
        it('should search the new page on page change', async () => {
            await load();
            const pageEvent: PageEvent = {
                pageIndex: 2,
                pageSize: 5,
                length: 20,
                previousPageIndex: 1
            };

            component.onPageChange(pageEvent);
            await load();

            expect(component.pageIndex()).toBe(2);
            expect(mockSearchFunction).toHaveBeenCalledWith('', 2, 5);
        });

        it('should keep the paginator on the current page index', async () => {
            mockSearchFunction.and.returnValue(of({ ...mockSearchResults, totalCount: 20 }));
            await load();

            component.pageIndex.set(2);
            await load();
            component.pageIndex.set(0);
            await load();

            const paginator = fixture.debugElement.query(By.directive(MatPaginator)).componentInstance as MatPaginator;
            expect(paginator.pageIndex).toBe(0);
        });
    });

    describe('Item Selection', () => {
        beforeEach(() => {
            fixture.detectChanges();
        });

        it('should check if item is selected correctly', () => {
            const item = mockSearchResults.items[0];
            component.selectedItem = item;

            expect(component.isSelected(item)).toBeTrue();
            expect(component.isSelected(mockSearchResults.items[1])).toBeFalse();
        });

        it('should disable submit button when no item is selected', () => {
            component.selectedItem = null;
            fixture.detectChanges();

            const confirmButton = fixture.debugElement.nativeElement.querySelector('[data-testid="confirm-button"]');
            expect(confirmButton.disabled).toBeTrue();
        });

        it('should toggle selection - select item when none selected', () => {
            const item = mockSearchResults.items[0];
            component.selectedItem = null;

            component.toggleSelection(item);

            expect(component.selectedItem).toBe(item);
        });

        it('should toggle selection - deselect item when already selected', () => {
            const item = mockSearchResults.items[0];
            component.selectedItem = item;

            component.toggleSelection(item);

            expect(component.selectedItem).toBeNull();
        });

        it('should toggle selection - select different item when another is selected', () => {
            const item1 = mockSearchResults.items[0];
            const item2 = mockSearchResults.items[1];
            component.selectedItem = item1;

            component.toggleSelection(item2);

            expect(component.selectedItem).toBe(item2);
        });

        it('should handle row click and prevent default', () => {
            const item = mockSearchResults.items[0];
            const mockEvent = jasmine.createSpyObj('MouseEvent', ['preventDefault']);
            spyOn(component, 'toggleSelection');

            component.onRowClick(item, mockEvent);

            expect(mockEvent.preventDefault).toHaveBeenCalled();
            expect(component.toggleSelection).toHaveBeenCalledWith(item);
        });
    });

    describe('Item Comparison', () => {
        it('should compare items by id when both have ids', () => {
            const item1 = { id: 1, name: 'John' };
            const item2 = { id: 1, name: 'Different Name' };
            const item3 = { id: 2, name: 'Jane' };

            component.selectedItem = item1;

            expect(component.isSelected(item2)).toBeTrue(); // Same id
            expect(component.isSelected(item3)).toBeFalse(); // Different id
        });

        it('should compare items by reference when no ids', () => {
            const item1 = { name: 'John' };
            const item2 = { name: 'John' };

            component.selectedItem = item1;

            expect(component.isSelected(item1)).toBeTrue(); // Same reference
            expect(component.isSelected(item2)).toBeFalse(); // Different reference
        });
    });

    describe('Column Utilities', () => {
        beforeEach(() => {
            fixture.detectChanges();
        });

        it('should get column value using display function', () => {
            const item = mockSearchResults.items[0];
            const column = mockSearchData.columns[0];

            const value = component.getColumnValue(item, column);

            expect(value).toBe('John Doe');
        });

        it('should find column by key', () => {
            const column = component.getColumnByKey('name');

            expect(column).toBe(mockSearchData.columns[0]);
            expect(column?.label).toBe('Name');
        });

        it('should return undefined for non-existent column key', () => {
            const column = component.getColumnByKey('nonexistent');

            expect(column).toBeUndefined();
        });
    });

    describe('Selection Count', () => {
        beforeEach(() => {
            fixture.detectChanges();
        });

        it('should return 1 when item is selected', () => {
            component.selectedItem = mockSearchResults.items[0];

            expect(component.getSelectedCount()).toBe(1);
        });

        it('should return 0 when no item is selected', () => {
            component.selectedItem = null;

            expect(component.getSelectedCount()).toBe(0);
        });
    });

    describe('Modal Actions', () => {
        beforeEach(() => {
            fixture.detectChanges();
        });

        it('should close dialog with selected item on confirm', () => {
            const selectedItem = mockSearchResults.items[0];
            component.selectedItem = selectedItem;

            component.onConfirm();

            const expectedResult: SearchModalResult = {
                selectedItem: selectedItem
            };
            expect(mockDialogRef.close).toHaveBeenCalledWith(expectedResult);
        });

        it('should close dialog with null selected item when none selected', () => {
            component.selectedItem = null;

            component.onConfirm();

            const expectedResult: SearchModalResult = {
                selectedItem: null
            };
            expect(mockDialogRef.close).toHaveBeenCalledWith(expectedResult);
        });
    });

    describe('Template Integration', () => {
        it('should display the dialog title', async () => {
            await load();

            const title = fixture.debugElement.nativeElement.querySelector('[mat-dialog-title]');
            expect(title.textContent.trim()).toBe(mockSearchData.title);
        });

        it('should display table with correct columns', async () => {
            await load();

            const table = fixture.debugElement.nativeElement.querySelector('[data-testid="search-results-table"]');
            expect(table).toBeTruthy();
        });

        it('should show no results message when no data', async () => {
            mockSearchFunction.and.returnValue(of({ items: [] }));

            await load();

            const noResults = fixture.debugElement.nativeElement.querySelector('[data-testid="no-results"]');
            expect(noResults).toBeTruthy();
            expect(noResults.querySelector('span').textContent.trim()).toBe('No results found');
        });

        it('should show paginator when totalCount > 0', async () => {
            mockSearchFunction.and.returnValue(of({ ...mockSearchResults, totalCount: 10 }));

            await load();

            const paginator = fixture.debugElement.nativeElement.querySelector('[data-testid="paginator"]');
            expect(paginator).toBeTruthy();
        });

        it('should disable confirm button when no selection', async () => {
            await load();
            component.selectedItem = null;
            fixture.detectChanges();

            const confirmButton = fixture.debugElement.nativeElement.querySelector('[data-testid="confirm-button"]');
            expect(confirmButton.disabled).toBeTrue();
        });

        it('should enable confirm button when item is selected', async () => {
            await load();
            component.selectedItem = mockSearchResults.items[0];
            fixture.detectChanges();

            const confirmButton = fixture.debugElement.nativeElement.querySelector('[data-testid="confirm-button"]');
            expect(confirmButton.disabled).toBeFalse();
        });
    });

    describe('Edge Cases', () => {
        it('should handle empty search results', async () => {
            mockSearchFunction.and.returnValue(of({ items: [] }));

            await load();

            expect(component.items()).toEqual([]);
            expect(component.totalCount()).toBe(0);
        });

        it('should handle search results with null items', async () => {
            mockSearchFunction.and.returnValue(of({ items: null }));

            await load();

            expect(component.items()).toEqual([]);
            expect(component.totalCount()).toBe(0);
        });

        it('should handle search results without items property', async () => {
            const directResults = [{ id: 1, name: 'Test' }];
            mockSearchFunction.and.returnValue(of(directResults));

            await load();

            expect(component.items()).toEqual(directResults);
            expect(component.totalCount()).toBe(1);
        });

        it('should handle items without ids in comparison', () => {
            const item1 = { name: 'Test1' };
            const item2 = { name: 'Test2' };

            component.selectedItem = item1;

            expect(component.isSelected(item1)).toBeTrue();
            expect(component.isSelected(item2)).toBeFalse();
        });

        it('should handle column with no display function gracefully', () => {
            const columnWithoutFunction = {
                key: 'test',
                label: 'Test',
                displayFunction: undefined as any
            };

            expect(() => {
                component.getColumnValue({ name: 'test' }, columnWithoutFunction);
            }).toThrow();
        });
    });
});
