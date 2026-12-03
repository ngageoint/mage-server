import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ExportService } from './export.service';
import { Observable, timer } from 'rxjs';
import { ExportListComponent } from './export-list/export-list.component';
import { ExportEmptyComponent } from './export-empty/export-empty.component';
import { ExportCreateComponent } from './export-create/export-create.component';

export enum ViewState { List, Create }

@Component({
  selector: 'export',
  templateUrl: 'export.component.html',
  styleUrls: ['./export.component.scss'],
  imports: [ExportListComponent, ExportEmptyComponent, ExportCreateComponent]
})
export class ExportComponent implements OnInit {

  protected readonly viewState = ViewState
  readonly view = signal(ViewState.List)
  readonly count = signal(0)

  private readonly refreshTimer$: Observable<number> = timer(0, 5000)

  private readonly destroyRef = inject(DestroyRef)
  readonly exportService = inject(ExportService)

  ngOnInit(): void {
    this.refreshTimer$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      this.exportService.fetchExports().subscribe()
    })

    this.exportService.exports$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (exports) => {
        this.count.set(exports.length)
      }
    })
  }

  onCreate(): void {
    this.view.set(ViewState.Create)
  }

  onCreateClose(): void {
    this.view.set(ViewState.List)
  }

}
