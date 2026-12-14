import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { rxResource, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialogRef, MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { Observable, Subject, debounceTime, distinctUntilChanged, tap } from 'rxjs';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatListModule } from '@angular/material/list';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';

export interface SearchModalColumn {
    key: string;
    label: string;
    displayFunction: (item: any) => string;
    width?: string;
}

export interface SearchModalData {
    title: string;
    searchPlaceholder: string;
    teamId?: string;
    searchFunction: (searchTerm: string, page: number, pageSize: number) => Observable<any>;
    columns: SearchModalColumn[];
    selectedItem?: any;
    icon?: string | ((item: any) => string) | null;
}

export interface SearchModalResult {
    selectedItem: any;
}

interface SearchModalPage {
    items: any[];
    totalCount: number;
}

const EMPTY_PAGE: SearchModalPage = { items: [], totalCount: 0 };

/**
 * Normalizes a search function result, either a page or a plain array, into a page.
 */
function toPage(results: any): SearchModalPage {
    if (!results) return EMPTY_PAGE;
    const items = Array.isArray(results) ? results : (results.items ?? []);
    return { items, totalCount: results.totalCount || items.length };
}

/**
 * A reusable modal component for searching and selecting items from a paginated list.
 * Provides a searchable table interface with customizable columns and search functionality.
 * Used for selecting users, events, or other entities to add to teams or perform other operations.
 */
@Component({
    selector: 'app-search-modal',
    templateUrl: './search-modal.component.html',
    styleUrls: ['./search-modal.component.scss'],
    imports: [
      FormsModule,
      MatDialogModule,
      MatFormFieldModule,
      MatInputModule,
      MatIconModule,
      MatButtonModule,
      MatListModule,
      MatPaginatorModule,
      MatProgressSpinnerModule
    ]
})
export class SearchModalComponent {
    readonly dialogRef = inject(MatDialogRef<SearchModalComponent>);
    readonly data = inject<SearchModalData>(MAT_DIALOG_DATA);

    columns: SearchModalColumn[] = [];

    readonly pageSize = 5;
    readonly pageIndex = signal(0);
    /** The text in the search box, updated on every keystroke. */
    readonly searchText = signal('');
    /** The debounced search term sent to the search function. */
    readonly searchTerm = signal('');
    private readonly searchTextChanges = new Subject<string>();

    /**
     * Runs the search function whenever the term or page changes. A new search
     * cancels the one in flight, so a slow, older response cannot replace newer results.
     */
    readonly results = rxResource({
        params: () => ({ term: this.searchTerm(), pageIndex: this.pageIndex() }),
        stream: ({ params }) => this.data.searchFunction(params.term, params.pageIndex, this.pageSize).pipe(
            tap({ error: (error) => console.error('Search error:', error) })
        )
    });

    /**
     * The last loaded page. While the next search loads, the resource has no
     * value, so this holds the previous page: its rows keep the results box the
     * same size under the spinner, and its total keeps the paginator in place.
     */
    private readonly page = linkedSignal<any, SearchModalPage>({
        source: () => {
            if (this.results.isLoading()) return undefined;
            return this.results.hasValue() ? this.results.value() : null;
        },
        computation: (results, previous) => results === undefined ? (previous?.value ?? EMPTY_PAGE) : toPage(results)
    });
    readonly items = computed(() => this.page().items);
    readonly totalCount = computed(() => this.page().totalCount);

    selectedItem: any = null;

    /**
     * Component constructor. Initializes the modal with provided data, sets up columns,
     * and debounces search box changes into the search term.
     */
    constructor() {
        if (this.data.selectedItem) {
            this.selectedItem = this.data.selectedItem;
        }

        this.columns = this.data.columns;

        this.searchTextChanges
            .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed())
            .subscribe((term) => {
                this.pageIndex.set(0);
                this.searchTerm.set(term);
            });
    }

    /**
     * Updates the current page index, which triggers a new search.
     * @param event - The pagination event containing the new page information
     */
    onPageChange(event: PageEvent): void {
        this.pageIndex.set(event.pageIndex);
    }

    /**
     * Checks if the given item is currently selected.
     * @param item - The item to check for selection status
     * @returns True if the item is selected, false otherwise
     */
    isSelected(item: any): boolean {
        return this.selectedItem && this.isSameItem(this.selectedItem, item);
    }

    /**
     * Toggles the selection state of an item.
     * @param item - The item to toggle selection for
     */
    toggleSelection(item: any): void {
        if (this.isSelected(item)) {
            this.selectedItem = null;
        } else {
            this.selectedItem = item;
        }
    }

    /**
     * Handles row click events to toggle item selection.
     * @param item - The item in the clicked row
     * @param event - The mouse event to prevent default behavior
     */
    onRowClick(item: any, event: MouseEvent): void {
        event.preventDefault();
        this.toggleSelection(item);
    }

    /**
     * Compares two items to determine if they are the same.
     * @param item1 - The first item to compare
     * @param item2 - The second item to compare
     * @returns if the items are the same
     */
    private isSameItem(item1: any, item2: any): boolean {
        // Compare by id if available, otherwise by reference
        if (item1.id && item2.id) {
            return item1.id === item2.id;
        }
        return item1 === item2;
    }

    /**
     * Resolves the list item icon for a row, supporting either a static icon name
     * or a function that derives the icon from the item.
     * @param item - The data item to derive the icon from
     * @returns The icon name to display, or null if no icon is configured
     */
    getItemIcon(item: any): string | null {
        if (!this.data.icon) return null;
        return typeof this.data.icon === 'function' ? this.data.icon(item) : this.data.icon;
    }

    /**
     * Gets the display value for a specific column and item.
     * @param item - The data item to get the value from
     * @param column - The column configuration containing the display function
     * @returns The formatted display string for the column
     */
    getColumnValue(item: any, column: SearchModalColumn): string {
        return column.displayFunction(item);
    }

    /**
     * Gets the secondary line text for a list item by joining all columns after the first.
     * @param item - The data item to get the value from
     * @returns The joined display string for the secondary columns
     */
    getSecondaryText(item: any): string {
        return this.columns.slice(1)
            .map(column => this.getColumnValue(item, column))
            .filter(text => !!text)
            .join(' • ');
    }

    /**
     * Finds a column configuration by its key.
     * @param key - The key of the column to find
     * @returns The column configuration if found, undefined otherwise
     */
    getColumnByKey(key: string): SearchModalColumn | undefined {
        return this.columns.find(col => col.key === key);
    }

    /**
     * Updates the search box text. After the debounce, the new term searches from the first page.
     * @param searchTerm - The new search term to filter results by
     */
    onSearchTermChanged(searchTerm: string): void {
        this.searchText.set(searchTerm);
        this.searchTextChanges.next(searchTerm);
    }

    /**
     * Clears the search box. Goes through the same debounce so a pending search cannot overwrite the clear.
     */
    onSearchCleared(): void {
        this.onSearchTermChanged('');
    }

    /**
     * Confirms the selection and closes the modal.
     */
    onConfirm(): void {
        this.dialogRef.close({
            selectedItem: this.selectedItem
        } as SearchModalResult);
    }

    /**
     * Gets the count of currently selected items.
     * @returns The number of selected items (0 or 1 for single selection)
     */
    getSelectedCount(): number {
        return this.selectedItem ? 1 : 0;
    }
}
