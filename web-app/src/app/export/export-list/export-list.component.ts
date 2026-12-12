import { Component, DestroyRef, OnInit, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatRippleModule } from '@angular/material/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ExportService } from '../export.service';
import { SidebarService } from 'src/app/sidebar/sidebar.service';
import { Export, ExportStatus } from '../entities.export';
import { ExportListItemComponent } from './export-list-item.component';

@Component({
  selector: 'export-list',
  templateUrl: 'export-list.component.html',
  styleUrls: ['./export-list.component.scss'],
  imports: [MatToolbarModule, MatRippleModule, MatDividerModule, MatButtonModule, MatIconModule, ExportListItemComponent]
})
export class ExportListComponent implements OnInit {
  readonly create = output<void>()

  protected readonly exportStatus = ExportStatus
  protected readonly exports = signal<Export[]>([])

  readonly exportService = inject(ExportService)
  private readonly sidebarService = inject(SidebarService)
  private readonly destroyRef = inject(DestroyRef)

  ngOnInit(): void {
    this.exportService.exports$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (exports => {
          this.exports.set(exports)
        })
      })
  }

  onCreate(): void {
    this.create.emit()
  }

  onClick(e: Export): void {
    this.sidebarService.viewExport(e)
  }
}
