import { Component, output } from "@angular/core"
import { MatIconModule } from "@angular/material/icon"
import { MatButtonModule } from "@angular/material/button"
import { A11yModule } from "@angular/cdk/a11y"

@Component({
    selector: 'export-empty',
    templateUrl: 'export-empty.component.html',
    styleUrls: ['./export-empty.component.scss'],
    imports: [MatIconModule, MatButtonModule, A11yModule]
})
export class ExportEmptyComponent {

  readonly open = output<void>()

  openExport(): void {
    this.open.emit()
  }
}
