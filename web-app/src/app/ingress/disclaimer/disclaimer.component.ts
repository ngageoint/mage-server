import { Component, input, output } from '@angular/core'
import { MatButtonModule } from '@angular/material/button'

export enum DisclaimerCloseReason  {
  ACCEPT, REJECT
}

export interface DisclaimerCloseEvent {
  reason: DisclaimerCloseReason
}

@Component({
    selector: 'disclaimer',
    templateUrl: './disclaimer.component.html',
    styleUrls: ['./disclaimer.component.scss'],
    imports: [
      MatButtonModule
    ]
})
export class DisclaimerComponent {
  readonly title = input<string>();
  readonly text = input<string>();
  readonly compact = input<boolean>(false);

  readonly closeEvent = output<DisclaimerCloseEvent>();

  onAccept(): void {
    this.closeEvent.emit({
      reason: DisclaimerCloseReason.ACCEPT
    })
  }

  onReject(): void {
    this.closeEvent.emit({
      reason: DisclaimerCloseReason.REJECT
    })
  }

}
